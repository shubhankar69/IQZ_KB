#!/usr/bin/env node
/**
 * The ERD.
 *
 * A generator rather than a hand-drawn SVG, because the schema changes and
 * a picture does not. The model below is the schema (every table, every
 * column, every relationship) and the drawing is derived from it, so
 * regenerating after a migration is one command:
 *
 *   node docs/erd.mjs
 *
 * The output is `docs/erd.svg`, which is what goes in the email: an SVG is
 * one attachment, it opens in any browser, and it stays sharp at any zoom.
 *
 * The columns shown are the ones that carry the shape of the schema: the
 * keys, the foreign keys, the enums, the generated columns. The six audit
 * columns every table carries are in the legend rather than in every box,
 * because repeating them nineteen times would say nothing and cost a lot
 * of space.
 */

/* -------------------------------------------------------------------------
 * The model
 * ---------------------------------------------------------------------- */

/** A column: its name and what makes it special. */
const PK = 'pk';
const FK = 'fk';
const U = 'u';
const GEN = 'gen';

const TABLES = [
  {
    name: 'users',
    x: 40,
    y: 140,
    w: 250,
    cols: [
      ['id', PK],
      ['keycloak_sub', U],
      ['email', U],
      ['display_name', ''],
      ['role', ''],
      ['identity_role', ''],
      ['role_override', ''],
      ['is_active', ''],
    ],
    notes: ['effective role = role_override ?? identity_role'],
  },
  {
    name: 'user_client_access',
    x: 40,
    y: 345,
    w: 250,
    cols: [
      ['user_id', FK],
      ['client_id', FK],
      ['source', ''],
    ],
    notes: [
      'PK (user_id, client_id)',
      'source: keycloak | manual',
      'created_by = the admin who granted it',
    ],
  },
  {
    name: 'audit_log',
    x: 40,
    y: 545,
    w: 250,
    cols: [
      ['id', PK],
      ['actor_id', FK],
      ['action', ''],
      ['entity_type', ''],
      ['entity_id', ''],
      ['meta', ''],
      ['created_at', ''],
    ],
    notes: ['append-only: the database refuses UPDATE and DELETE'],
  },
  {
    name: 'search_queries',
    x: 40,
    y: 760,
    w: 250,
    cols: [
      ['id', PK],
      ['created_by', FK],
      ['raw_query', ''],
      ['normalized_query', ''],
      ['query_kind', ''],
      ['filters', ''],
      ['result_count', ''],
    ],
    notes: ['every search is logged: the raw material for unmet demand'],
  },

  {
    name: 'clients',
    x: 340,
    y: 140,
    w: 250,
    cols: [
      ['id', PK],
      ['slug', U],
      ['name', ''],
      ['description', ''],
      ['is_active', ''],
    ],
    notes: ['a customer organisation', 'created_by = the admin who made it'],
  },
  {
    name: 'projects',
    x: 340,
    y: 320,
    w: 250,
    cols: [
      ['id', PK],
      ['client_id', FK],
      ['slug', ''],
      ['name', ''],
      ['description', ''],
      ['repo_url', ''],
      ['tech_stack', ''],
      ['status', ''],
    ],
    notes: ['UNIQUE (client_id, slug)'],
  },
  {
    name: 'tags',
    x: 340,
    y: 545,
    w: 250,
    cols: [
      ['id', PK],
      ['slug', U],
      ['display_name', ''],
      ['kind', ''],
      ['is_canonical', ''],
      ['created_by', FK],
    ],
    notes: [
      'kind: technology | category | error_code | …',
      'is_canonical = curated, not free-form',
    ],
  },
  {
    name: 'tag_aliases',
    x: 340,
    y: 745,
    w: 250,
    cols: [
      ['alias_slug', ''],
      ['canonical_tag_id', FK],
    ],
    notes: ['PK (alias_slug, canonical_tag_id)', 'the name that was merged away'],
  },
  {
    name: 'tag_similarity_ignores',
    x: 340,
    y: 885,
    w: 250,
    cols: [
      ['tag_id', FK],
      ['canonical_tag_id', FK],
    ],
    notes: ['PK (tag_id, canonical_tag_id)', 'a pair a curator decided not to merge'],
  },

  {
    name: 'article_tags',
    x: 640,
    y: 545,
    w: 250,
    cols: [
      ['article_id', FK],
      ['tag_id', FK],
      ['source', ''],
    ],
    notes: ['PK (article_id, tag_id)', 'source: author | auto_extracted | suggested'],
  },
  {
    name: 'article_impressions',
    x: 640,
    y: 880,
    w: 250,
    cols: [
      ['query_id', FK],
      ['article_id', FK],
      ['position', ''],
      ['clicked', ''],
    ],
    notes: ['PK (query_id, article_id)'],
  },

  {
    name: 'articles',
    x: 940,
    y: 140,
    w: 340,
    cols: [
      ['id', PK],
      ['slug', U],
      ['title', ''],
      ['symptom', ''],
      ['error_signature', ''],
      ['error_fingerprint', ''],
      ['root_cause', ''],
      ['solution_md', ''],
      ['code_text', ''],
      ['prose_tsv', GEN],
      ['code_tsv', GEN],
      ['classification', ''],
      ['client_id', FK],
      ['project_id', FK],
      ['version_scope', ''],
      ['status', ''],
      ['duplicate_of_id', FK],
      ['superseded_by_id', FK],
      ['published_by', FK],
      ['published_at', ''],
      ['view_count', ''],
      ['created_by', FK],
    ],
    notes: [
      'prose_tsv / code_tsv are GENERATED columns',
      'client_id + project_id = attribution, not access control',
      'duplicate_of_id / superseded_by_id point back at articles',
    ],
    hub: true,
  },

  {
    name: 'article_code_blocks',
    x: 1350,
    y: 140,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['position', ''],
      ['language', ''],
      ['content', ''],
      ['content_hash', ''],
    ],
    notes: ['UNIQUE (article_id, position)', 'parsed out of solution_md on save'],
  },
  {
    name: 'attachments',
    x: 1350,
    y: 310,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['filename', ''],
      ['mime_type', ''],
      ['size_bytes', ''],
      ['storage_key', U],
      ['checksum', ''],
      ['extracted_text', ''],
      ['classification', ''],
      ['scan_status', ''],
      ['status', ''],
      ['created_by', FK],
    ],
    notes: ['the bytes live in object storage'],
  },
  {
    name: 'verifications',
    x: 1350,
    y: 560,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['created_by', FK],
      ['outcome', ''],
      ['note', ''],
    ],
    notes: [
      'UNIQUE (article_id, created_by)',
      'outcome: worked | did_not_work | different_cause',
    ],
  },
  {
    name: 'comments',
    x: 1350,
    y: 715,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['parent_id', FK],
      ['body_md', ''],
      ['created_by', FK],
    ],
    notes: ['parent_id = a reply to another comment'],
  },
  {
    name: 'article_revisions',
    x: 1350,
    y: 860,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['revision', ''],
      ['snapshot', ''],
      ['edit_summary', ''],
      ['created_by', FK],
    ],
    notes: ['UNIQUE (article_id, revision)'],
  },
  {
    name: 'bookmarks',
    x: 1350,
    y: 1020,
    w: 330,
    cols: [
      ['created_by', FK],
      ['article_id', FK],
    ],
    notes: ['PK (created_by, article_id)'],
  },
  {
    name: 'article_views',
    x: 1350,
    y: 1120,
    w: 330,
    cols: [
      ['id', PK],
      ['article_id', FK],
      ['user_id', FK],
      ['viewed_hour', ''],
    ],
    notes: [
      'UNIQUE (article_id, user_id, viewed_hour)',
      'a trigger moves articles.view_count',
    ],
  },
];

/**
 * The relationships.
 *
 * An arrow points at the table that holds the foreign key: the child.
 * `via` is the corner points of an orthogonal route, used where a straight
 * line would cross a box or another line.
 */
const EDGES = [
  // identity
  { from: ['users', 'bottom'], to: ['user_client_access', 'top'] },
  { from: ['user_client_access', 'right'], to: ['clients', 'left'] },
  { from: ['clients', 'bottom'], to: ['projects', 'top'] },
  { from: ['clients', 'right'], to: ['articles', 'left', 0.17] },
  { from: ['projects', 'right'], to: ['articles', 'left', 0.35] },
  { from: ['users', 'top'], to: ['articles', 'top', 0.47], via: [[165, 96], [1100, 96]] },

  // the hub and its children
  { from: ['articles', 'right', 0.07], to: ['article_code_blocks', 'left', 0.5] },
  { from: ['articles', 'right', 0.19], to: ['attachments', 'left', 0.5] },
  { from: ['articles', 'right', 0.44], to: ['verifications', 'left', 0.5] },
  { from: ['articles', 'right', 0.63], to: ['comments', 'left', 0.5] },
  { from: ['articles', 'right', 0.78], to: ['article_revisions', 'left', 0.5] },
  { from: ['articles', 'right', 0.88], to: ['bookmarks', 'left', 0.5] },
  { from: ['articles', 'right', 0.95], to: ['article_views', 'left', 0.5] },

  // taxonomy
  { from: ['tags', 'right'], to: ['article_tags', 'left'] },
  { from: ['article_tags', 'right'], to: ['articles', 'left', 0.95] },
  { from: ['tags', 'bottom'], to: ['tag_aliases', 'top'] },
  {
    from: ['tags', 'left', 0.9],
    to: ['tag_similarity_ignores', 'left'],
    via: [[315, 690], [315, 934]],
  },

  // search and analytics
  {
    from: ['article_impressions', 'left'],
    to: ['search_queries', 'bottom'],
    via: [[615, 937], [615, 1060], [165, 1060]],
  },
  {
    from: ['article_impressions', 'bottom'],
    to: ['articles', 'bottom', 0.47],
    via: [[765, 1100], [1100, 1100]],
  },

  // audit
  {
    from: ['users', 'left'],
    to: ['audit_log', 'left'],
    via: [[18, 227], [18, 625]],
  },
];

/* -------------------------------------------------------------------------
 * Drawing
 * ---------------------------------------------------------------------- */

const ROW_H = 15;
const NOTE_H = 13;
const HEADER_H = 26;
const PAD_TOP = 8;
const PAD_BOTTOM = 8;

const MARGIN = 40;
const CANVAS_W = 1740;
const LEGEND_H = 120;

const C = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#94a3b8',
  edge: '#7c8ca3',
  head: '#e2e8f0',
  hubHead: '#bfdbfe',
  body: '#ffffff',
  fk: '#1d4ed8',
  band: '#f8fafc',
};

for (const t of TABLES) {
  t.h = PAD_TOP + HEADER_H + t.cols.length * ROW_H + t.notes.length * NOTE_H + PAD_BOTTOM;
}

const byName = new Map(TABLES.map((t) => [t.name, t]));

/** The point on a box where an edge starts or ends. */
function anchor([name, side, frac = 0.5]) {
  const t = byName.get(name);
  if (!t) throw new Error(`no such table: ${name}`);
  switch (side) {
    case 'left':
      return { x: t.x, y: t.y + t.h * frac };
    case 'right':
      return { x: t.x + t.w, y: t.y + t.h * frac };
    case 'top':
      return { x: t.x + t.w * frac, y: t.y };
    case 'bottom':
      return { x: t.x + t.w * frac, y: t.y + t.h };
    default:
      throw new Error(`no such side: ${side}`);
  }
}

function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/* -------------------------------------------------------------------------
 * The output
 * ---------------------------------------------------------------------- */

const out = [];
const push = (line) => out.push(line);

const contentBottom = Math.max(...TABLES.map((t) => t.y + t.h));
const canvasH = contentBottom + LEGEND_H + MARGIN;

push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${canvasH}" ` +
    `viewBox="0 0 ${CANVAS_W} ${canvasH}" font-family="Segoe UI, Helvetica Neue, Arial, sans-serif">`,
);
push(`<title>IQZ KB: entity relationship diagram</title>`);
push(
  `<desc>Derived from apps/api/src/db/migrations. Generated by docs/erd.mjs. Do not edit by hand.</desc>`,
);
push(`<defs>
  <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M 0 0 L 10 5 L 0 10 z" fill="${C.edge}"/>
  </marker>
</defs>`);
push(`<rect width="${CANVAS_W}" height="${canvasH}" fill="#ffffff"/>`);

// ---- the title block
push(
  `<text x="${MARGIN}" y="42" font-size="21" font-weight="600" fill="${C.ink}">` +
    `IQZ KB: entity relationship diagram</text>`,
);
push(
  `<text x="${MARGIN}" y="66" font-size="12.5" fill="${C.muted}">` +
    `PostgreSQL 16 · ${TABLES.length} tables · derived from <tspan font-family="Consolas, Menlo, monospace">apps/api/src/db/migrations</tspan>` +
    ` · generated by <tspan font-family="Consolas, Menlo, monospace">docs/erd.mjs</tspan></text>`,
);

// ---- the edges, drawn first so the boxes sit on top of them
push(`<g stroke="${C.edge}" stroke-width="1.1" fill="none" stroke-linejoin="round">`);
for (const edge of EDGES) {
  const points = [anchor(edge.from), ...(edge.via ?? []).map(([x, y]) => ({ x, y })), anchor(edge.to)];
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  push(`<path d="${d}" marker-end="url(#arrow)"/>`);
}
push(`</g>`);

// ---- the self-references
push(`<g stroke="${C.edge}" stroke-width="1.1" fill="none" stroke-linejoin="round">`);
{
  // articles.duplicate_of_id / superseded_by_id point at articles
  push(`<path d="M 940 200 L 912 200 L 912 120 L 1000 120 L 1000 138" marker-end="url(#arrow)"/>`);
  // comments.parent_id points at comments
  push(`<path d="M 1680 745 L 1706 745 L 1706 700 L 1620 700 L 1620 713" marker-end="url(#arrow)"/>`);
}
push(`</g>`);

// ---- the boxes
for (const t of TABLES) {
  const headFill = t.hub ? C.hubHead : C.head;

  push(
    `<g>` +
      `<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="6" fill="${C.body}" stroke="${C.line}" stroke-width="1"/>` +
      `<path d="M ${t.x} ${t.y + 6} a 6 6 0 0 1 6 -6 h ${t.w - 12} a 6 6 0 0 1 6 6 v ${HEADER_H - 6} h ${-t.w} z" fill="${headFill}"/>` +
      `<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="6" fill="none" stroke="${C.line}" stroke-width="1"/>` +
      `<text x="${t.x + 12}" y="${t.y + 18}" font-size="13" font-weight="600" fill="${C.ink}">${esc(t.name)}</text>`,
  );

  let y = t.y + PAD_TOP + HEADER_H;
  for (const [name, kind] of t.cols) {
    const colour = kind === FK ? C.fk : C.ink;
    const weight = kind === PK ? '600' : '400';
    push(
      `<text x="${t.x + 12}" y="${y + 11}" font-size="10.5" font-weight="${weight}" ` +
        `fill="${colour}" font-family="Consolas, Menlo, monospace">${esc(name)}</text>`,
    );
    if (kind === PK) push(pushBadge(t, y, 'PK'));
    if (kind === FK) push(pushBadge(t, y, 'FK'));
    if (kind === U) push(pushBadge(t, y, 'U'));
    if (kind === GEN) push(pushBadge(t, y, 'GEN'));
    y += ROW_H;
  }

  for (const note of t.notes) {
    push(
      `<text x="${t.x + 12}" y="${y + 10}" font-size="9" font-style="italic" fill="${C.muted}">${esc(note)}</text>`,
    );
    y += NOTE_H;
  }

  push(`</g>`);
}

function pushBadge(t, y, label) {
  const width = label.length * 5.6 + 8;
  return (
    `<rect x="${t.x + t.w - width - 10}" y="${y + 1}" width="${width}" height="11" rx="2.5" fill="${C.band}" stroke="#cbd5e1" stroke-width="0.6"/>` +
    `<text x="${t.x + t.w - 16}" y="${y + 9.5}" font-size="7.5" font-weight="600" fill="${C.muted}" text-anchor="end">${label}</text>`
  );
}

// ---- the legend
const legendY = contentBottom + 34;
push(
  `<rect x="${MARGIN}" y="${legendY}" width="${CANVAS_W - MARGIN * 2}" height="86" rx="6" fill="${C.band}" stroke="#cbd5e1" stroke-width="1"/>`,
);
push(
  `<text x="${MARGIN + 16}" y="${legendY + 22}" font-size="11.5" font-weight="600" fill="${C.ink}">Reading the diagram</text>`,
);
push(
  `<text x="${MARGIN + 16}" y="${legendY + 42}" font-size="10.5" fill="${C.muted}">` +
    `PK primary key · FK foreign key · U unique · GEN generated column · an arrow points at the table holding the foreign key</text>`,
);
push(
  `<text x="${MARGIN + 16}" y="${legendY + 60}" font-size="10.5" fill="${C.muted}">` +
    `Every table carries the same six audit columns: created_at, created_by, updated_at, updated_by, deleted_at, deleted_by, except audit_log, which is append-only.</text>`,
);
push(
  `<text x="${MARGIN + 16}" y="${legendY + 78}" font-size="10.5" fill="${C.muted}">` +
    `A deleted row is kept, stamped and hidden from every read. Row Level Security is on every table; the application role owns nothing.</text>`,
);

push(`</svg>`);

const svg = out.join('\n');

/* -------------------------------------------------------------------------
 * Checks: a diagram that lies is worse than no diagram
 * ---------------------------------------------------------------------- */

const problems = [];

for (let i = 0; i < TABLES.length; i += 1) {
  for (let j = i + 1; j < TABLES.length; j += 1) {
    const a = TABLES[i];
    const b = TABLES[j];
    const overlaps =
      a.x < b.x + b.w &&
      b.x < a.x + a.w &&
      a.y < b.y + b.h &&
      b.y < a.y + a.h;
    if (overlaps) problems.push(`boxes overlap: ${a.name} and ${b.name}`);
  }
}

for (const t of TABLES) {
  if (t.x < 0 || t.y < 0 || t.x + t.w > CANVAS_W || t.y + t.h > canvasH) {
    problems.push(`box out of bounds: ${t.name}`);
  }
}

for (const edge of EDGES) {
  const points = [anchor(edge.from), ...(edge.via ?? []).map(([x, y]) => ({ x, y })), anchor(edge.to)];
  for (const p of points) {
    if (p.x < 0 || p.x > CANVAS_W || p.y < 0 || p.y > canvasH) {
      problems.push(`edge point out of bounds in ${edge.from[0]} -> ${edge.to[0]}`);
    }
  }
}

/**
 * A line that crosses a table is a line that says the wrong thing.
 *
 * Every segment of every edge is tested against every box it does not
 * belong to, so a route that would cut through a table is caught rather
 * than shipped.
 */
function segmentHitsBox(p, q, box) {
  // Liang–Barsky clip of the segment against the box.
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let t0 = 0;
  let t1 = 1;
  const edges = [
    [-dx, p.x - box.x],
    [dx, box.x + box.w - p.x],
    [-dy, p.y - box.y],
    [dy, box.y + box.h - p.y],
  ];
  for (const [num, den] of edges) {
    if (num === 0) {
      if (den < 0) return false;
      continue;
    }
    const r = den / num;
    if (num < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t1 > t0;
}

for (const edge of EDGES) {
  const points = [anchor(edge.from), ...(edge.via ?? []).map(([x, y]) => ({ x, y })), anchor(edge.to)];
  for (let i = 0; i < points.length - 1; i += 1) {
    for (const t of TABLES) {
      if (t.name === edge.from[0] || t.name === edge.to[0]) continue;
      if (segmentHitsBox(points[i], points[i + 1], t)) {
        problems.push(
          `edge ${edge.from[0]} -> ${edge.to[0]} crosses ${t.name} at segment ${i}`,
        );
      }
    }
  }
}

// Every table except audit_log carries the six audit columns.
const auditTables = new Set([
  'users',
  'clients',
  'projects',
  'user_client_access',
  'articles',
  'article_code_blocks',
  'attachments',
  'verifications',
  'comments',
  'article_revisions',
  'bookmarks',
  'tags',
  'tag_aliases',
  'tag_similarity_ignores',
  'article_tags',
  'search_queries',
  'article_impressions',
  'article_views',
]);
for (const t of TABLES) {
  if (t.name === 'audit_log') continue;
  if (!auditTables.has(t.name)) problems.push(`missing from the audit-column set: ${t.name}`);
}

if (problems.length > 0) {
  console.error('The diagram does not add up:\n  ' + problems.join('\n  '));
  process.exit(1);
}

process.stdout.write(`docs/erd.svg: ${TABLES.length} tables, ${EDGES.length + 2} relationships\n`);
process.stdout.write(`${CANVAS_W} x ${canvasH}\n`);

await import('node:fs/promises').then((fs) => fs.writeFile('docs/erd.svg', svg + '\n', 'utf8'));
