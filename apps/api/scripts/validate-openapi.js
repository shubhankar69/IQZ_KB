/* eslint-disable no-console */
/**
 * Validate the generated OpenAPI specification.
 *
 * The specification is generated from the running application, so it
 * cannot drift from the API. What it *can* do is be incomplete: an
 * operation with no description, a response with no schema, a reference
 * to a schema that is not there. This checks for those.
 *
 *   node apps/api/scripts/validate-openapi.js
 */
const fs = require('fs');
const path = require('path');

const SPEC = path.resolve(__dirname, '../../../docs/openapi.json');

/** The HTTP methods the specification may carry. */
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

/**
 * The failures.
 *
 * Every check pushes onto this rather than stopping at the first one: a
 * report that stops at the first problem is a report that has to be run
 * once per problem.
 */
const problems = [];

function fail(where, what) {
  problems.push(`${where}: ${what}`);
}

/**
 * Whether a reference resolves.
 *
 * A `$ref` is a path into the document, so it resolves if walking the
 * path from the root finds something.
 */
function resolves(document, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return false;

  let node = document;
  for (const segment of ref.slice(2).split('/')) {
    if (node === undefined || node === null) return false;
    node = node[segment];
  }

  return node !== undefined && node !== null;
}

/**
 * Every `$ref` in the document.
 */
function eachRef(node, visit) {
  if (!node || typeof node !== 'object') return;

  if (Array.isArray(node)) {
    for (const item of node) eachRef(item, visit);
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref') visit(value);
    else eachRef(value, visit);
  }
}

if (!fs.existsSync(SPEC)) {
  console.error(`No specification at ${SPEC}. Run: npm run openapi`);
  process.exit(1);
}

const document = JSON.parse(fs.readFileSync(SPEC, 'utf8'));

/**
 * The document itself.
 */
if (!/^3\.\d+\.\d+$/.test(document.openapi ?? '')) {
  fail('the document', `the version is ${document.openapi}, and it should be 3.x`);
}

if (!document.info?.title || !document.info?.version) {
  fail('info', 'the title or the version is missing');
}

if (!document.paths || Object.keys(document.paths).length === 0) {
  fail('paths', 'there are no paths');
}

/**
 * The security schemes.
 *
 * The bearer scheme is the one the application routes use, and the cookie
 * is the one the session routes use. A document with neither is a
 * document that says how to call the API without saying how to be let in.
 */
const schemes = document.components?.securitySchemes ?? {};
if (!schemes.bearer) fail('components.securitySchemes', 'there is no bearer scheme');
if (!schemes.session) fail('components.securitySchemes', 'there is no session cookie scheme');

/**
 * The operations.
 */
const operations = [];
const operationIds = new Map();

for (const [route, item] of Object.entries(document.paths ?? {})) {
  for (const [method, operation] of Object.entries(item)) {
    if (!METHODS.includes(method)) continue;

    const where = `${method.toUpperCase()} ${route}`;
    operations.push({ route, method, operation, where });

    if (!operation.operationId) {
      fail(where, 'there is no operationId');
    } else if (operationIds.has(operation.operationId)) {
      fail(where, `the operationId "${operation.operationId}" is also used by ${operationIds.get(operation.operationId)}`);
    } else {
      operationIds.set(operation.operationId, where);
    }

    if (!operation.summary) fail(where, 'there is no summary');
    if (!operation.description) fail(where, 'there is no description');
    if (!operation.tags || operation.tags.length === 0) fail(where, 'there are no tags');

    /**
     * The responses.
     */
    const responses = operation.responses ?? {};
    const codes = Object.keys(responses);

    if (codes.length === 0) fail(where, 'there are no responses');

    if (!codes.some((code) => code.startsWith('2'))) {
      fail(where, 'there is no successful response');
    }

    for (const [code, response] of Object.entries(responses)) {
      if (!response.description) fail(where, `the ${code} response has no description`);

      for (const [contentType, media] of Object.entries(response.content ?? {})) {
        if (!media.schema) {
          fail(where, `the ${code} ${contentType} response has no schema`);
          continue;
        }

        const schema = media.schema;
        const empty =
          !schema.$ref &&
          !schema.type &&
          !schema.oneOf &&
          !schema.anyOf &&
          !schema.allOf &&
          !schema.properties;

        if (empty) {
          fail(where, `the ${code} ${contentType} response has an empty schema`);
        }
      }
    }

    /**
     * The request body.
     */
    for (const [contentType, media] of Object.entries(operation.requestBody?.content ?? {})) {
      if (!media.schema) {
        fail(where, `the request body ${contentType} has no schema`);
      }
    }

    /**
     * The parameters.
     */
    for (const parameter of operation.parameters ?? []) {
      if (!parameter.description) {
        fail(where, `the ${parameter.in} parameter "${parameter.name}" has no description`);
      }

      if (!parameter.schema && !parameter.content) {
        fail(where, `the ${parameter.in} parameter "${parameter.name}" has no schema`);
      }
    }

    /**
     * The security requirement.
     *
     * A requirement that names a scheme the document does not define is
     * a requirement nobody can satisfy, and Swagger UI shows it in the
     * Authorize dialog as a scheme that is not there.
     */
    for (const requirement of operation.security ?? []) {
      for (const name of Object.keys(requirement)) {
        if (!schemes[name]) {
          fail(where, `the security requirement names "${name}", which is not a scheme in the document`);
        }
      }
    }
  }
}

/**
 * The references.
 */
eachRef(document, (ref) => {
  if (!resolves(document, ref)) fail('the document', `the reference "${ref}" does not resolve`);
});

/**
 * The report.
 */
const byMethod = {};
const byTag = {};
let authenticated = 0;
let publicOperations = 0;

/**
 * Whether the document names a security requirement that applies to every
 * operation that does not name one of its own.
 */
const globalSecurity = Array.isArray(document.security) ? document.security : [];

for (const [route, item] of Object.entries(document.paths ?? {})) {
  for (const [method, operation] of Object.entries(item)) {
    if (!METHODS.includes(method)) continue;

    byMethod[method] = (byMethod[method] ?? 0) + 1;

    for (const tag of operation.tags ?? []) {
      byTag[tag] = (byTag[tag] ?? 0) + 1;
    }

    /**
     * An operation that names no security requirement of its own falls
     * back to the document's, and an operation that names an empty one
     * asks for no credential at all.
     */
    const security = operation.security ?? globalSecurity;
    const secured = Array.isArray(security) && security.length > 0;

    if (secured) authenticated += 1;
    else publicOperations += 1;
  }
}

console.log('The OpenAPI specification');
console.log(`  ${document.openapi}  ${document.info.title} ${document.info.version}`);
console.log(`  ${Object.keys(document.paths ?? {}).length} paths, ${operations.length} operations`);
console.log(`  ${Object.keys(document.components?.schemas ?? {}).length} schemas`);
console.log(`  ${authenticated} authenticated, ${publicOperations} public`);
console.log('');
console.log('  By method');
for (const [method, count] of Object.entries(byMethod).sort()) {
  console.log(`    ${method.toUpperCase().padEnd(6)} ${count}`);
}
console.log('');
console.log('  By tag');
for (const [tag, count] of Object.entries(byTag).sort()) {
  console.log(`    ${tag.padEnd(12)} ${count}`);
}
console.log('');

if (problems.length > 0) {
  console.error(`  ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`    - ${problem}`);
  process.exit(1);
}

console.log('  No problems found.');
