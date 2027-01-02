import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import {
  canContribute,
  canCurate,
  canDeleteArticle,
  canEditArticle,
  canVerifyFix,
  type ArticleStatus,
  type VerificationOutcome,
} from '../shared';
import { useSession } from '../lib/auth';
import { useArticle, useRelated, useRevisions } from '../lib/queries/use-article';
import { useComments, useVerification } from '../lib/queries/use-feedback';
import { useRecordView } from '../lib/queries/use-view';
import { setShareToken } from '../lib/share-token';
import { clientName, projectName, useProjects } from '../lib/queries/use-taxonomy';
import { daysSince, formatDate } from '../lib/format';
import { useIsReading, useReadingMode } from '../lib/reading-mode';
import { useShortcutCommand } from '../lib/shortcuts';
import { publishNotice } from '../lib/notice-bus';
import { cn } from '../lib/cn';
import { errorMessage, isNotFound } from '../lib/errors';
import { EmptyState, NotFoundPanel } from '../components/EmptyState';
import { RestrictedNotice } from '../components/RestrictedNotice';
import { Button } from '../components/ui/button';
import { Spinner } from '../components/ui/spinner';
import { ArticleActions } from '../components/article/ArticleActions';
import { ArticleBody } from '../components/article/ArticleBody';
import { ArticleHeader } from '../components/article/ArticleHeader';
import { ArticleSidebar } from '../components/article/ArticleSidebar';
import { CommentsPanel } from '../components/article/CommentsPanel';
import { ReadingModeToggle } from '../components/article/ReadingModeToggle';
import { ShareLinkPanel } from '../components/article/ShareLinkPanel';
import { RelatedArticles } from '../components/article/RelatedArticles';
import { VerificationPanel } from '../components/article/VerificationPanel';

/**
 * An article.
 *
 * The page is the composition; the parts live in `components/article`.
 * What is left here is the reading of the URL, the decision about what
 * this reader may do, and the arrangement of the pieces.
 */
export function ArticlePage() {
  const { slug = '' } = useParams();
  const { user, clients } = useSession();
  const location = useLocation();
  const navigate = useNavigate();

  /**
   * The share link this page was opened with, if it was.
   *
   * The token is in the URL because a link has to be a link: something a
   * person can be sent. It is handed to the HTTP client for as long as
   * this page is open, so that every request the page makes for the
   * article carries it, and taken back when the reader leaves.
   */
  const [searchParams] = useSearchParams();
  const shareToken = searchParams.get('share') ?? undefined;

  /**
   * Whether the page was opened through a share link.
   *
   * A link opens one article, and the page behaves as a link-opened
   * page for as long as it is open: the link is what the reader has,
   * so the link is what the page offers them.
   */
  const shared = Boolean(shareToken);

  useEffect(() => {
    setShareToken(shareToken);
    return () => setShareToken(undefined);
  }, [shareToken]);

  /**
   * Whether this article is being read rather than administered.
   *
   * The page asks the same question the shell asks, so the rail and the
   * article agree about what is on screen. The switch itself is the
   * reader's preference, so it lives in the store.
   */
  const reading = useIsReading();
  const toggleReading = useReadingMode((state) => state.toggle);

  /**
   * Something the page they came from needs to say: the editor, when an
   * article was saved but publishing it failed. It is in the navigation
   * state rather than the URL, so it does not survive a reload or a
   * shared link.
   */
  const navState = location.state as { notice?: string; status?: ArticleStatus } | null;
  const notice = navState?.notice;

  /**
   * The status of the article, as far as it is known.
   *
   * The page they came from usually knows it: every list that links to
   * an article carries its status, so the link can carry it too. That
   * matters because the status decides which requests are worth making,
   * and a request that is not worth making should not be waited for
   * before the decision can be made.
   *
   * It is a hint, not a fact: the navigation state does not survive a
   * reload or a shared link, so the article itself settles it when the
   * hint is missing.
   */
  const statusHint = navState?.status;

  const [revealed, setRevealed] = useState(false);

  /**
   * The verdict waiting for its note.
   *
   * "Didn't work" and "a different cause" have to be explained, and the
   * explanation is written in the one box the page has (the note box
   * below the buttons). A second box on top of it would be two boxes
   * asking the same question.
   */
  const [pendingOutcome, setPendingOutcome] = useState<VerificationOutcome | null>(null);

  const article = useArticle(slug, revealed, shared);

  /**
   * Whether this article is still a draft.
   *
   * A draft is not in the search index, so nobody can arrive at it by
   * looking for it. The people who open one are its author and the
   * people curating it, which is a different thing from a reader
   * arriving, so a draft carries none of the numbers that count readers:
   * no views, no verdicts, no discussion.
   *
   * The hint is believed when it says draft, because believing it costs
   * only a missed number. The article has the final word when it says
   * draft and the hint says otherwise.
   */
  const isDraft = statusHint === 'draft' || article.data?.status === 'draft';

  /**
   * The status, once it is settled.
   *
   * `undefined` means it is not known yet, which is the case on a direct
   * load or a reload: there is no hint to go on, so the page waits for
   * the article before it decides what to ask for.
   */
  const knownStatus = statusHint ?? article.data?.status;

  /**
   * The article's id, but only once it is worth asking about.
   *
   * The verdicts and the discussion are not shown on a draft, so they are
   * not fetched for one either: a request whose answer is thrown away is
   * latency the reader waits for. Both are keyed by the article's id, so
   * they could not have been asked for before it arrived in any case.
   */
  const readableId = isDraft ? undefined : article.data?.id;

  /**
   * Whether this reader may revise this article.
   *
   * The question is asked of the article that is on screen rather than
   * of the one that was on screen when the page was drawn, because the
   * article arrives after the page does.
   */
  const mayRevise = () => {
    const current = article.data;

    if (!current) return false;

    return canContribute(user?.role) && canEditArticle(user?.role, user?.id, current.authorId);
  };

  /**
   * The link to this article, for a reader who wants to send it to
   * somebody.
   */
  useShortcutCommand({
    id: 'article.copy-link',
    keys: ['c'],
    description: 'Copy the link to the article',
    group: 'Reading',
    where: 'on an article',
    run: () => {
      const link = `${window.location.origin}/articles/${slug}`;

      void navigator.clipboard.writeText(link).then(
        () => publishNotice('Link copied'),
        () => publishNotice('Could not reach the clipboard. Copy the address by hand.'),
      );
    },
  });

  /**
   * Revising the article.
   *
   * The same rule the Edit button follows: an author may revise their
   * own article and a curator may revise anybody's. A reader who may
   * not is not offered the key either, and the sheet says where it
   * applies.
   */
  useShortcutCommand({
    id: 'article.edit',
    keys: ['e'],
    description: 'Edit the article',
    group: 'Writing',
    where: 'on an article you may revise',
    when: () => mayRevise(),
    run: () => navigate(`/articles/${slug}/edit`),
  });

  /**
   * The revision history, which is keyed by the slug and so could be
   * asked for straight away.
   *
   * It is asked for as soon as it is known not to be a draft, which is
   * what keeps it beside the article rather than behind it.
   */
  const revisions = useRevisions(slug, knownStatus !== undefined && knownStatus !== 'draft');
  const related = useRelated(slug, !shared);
  const projects = useProjects(Boolean(article.data?.clientId || article.data?.projectId));
  /**
   * The verdicts and the discussion.
   *
   * The reveal flag goes with them: the body of a `secret` article is
   * withheld until the reader asks for it, and the words of the thread
   * on it are withheld for the same reason. A reader who has asked for
   * the article has asked for the thread as well, and the ask is on the
   * record either way.
   */
  const verification = useVerification(readableId, revealed);
  const comments = useComments(readableId, revealed);

  /**
   * The article has been opened, so it has been read.
   *
   * A view is a reader arriving. It is recorded here, where the page
   * opens, rather than on the fetch: the article is fetched again
   * whenever something about it changes, and counting those fetches
   * counted the refetches.
   *
   * A draft is not read by anybody, it is worked on, so it is not
   * counted.
   */
  useRecordView(isDraft ? undefined : article.data?.id);

  if (article.isLoading) {
    return <Spinner className="mx-auto my-16" />;
  }

  /**
   * A failure to load is not a missing article.
   *
   * The two used to be the same screen: a timeout, a 500 and an article
   * that is genuinely not there all produced "Article not found", which
   * says the article may have been archived. A timeout says nothing of
   * the sort, and the reader was told the wrong thing about a page they
   * were reading a minute ago.
   */
  if (article.isError) {
    /**
     * A link that has been revoked.
     *
     * The reader arrived by a share link and the article is not there
     * any more. The likeliest reason is that the link was revoked, and
     * saying so is the difference between a reader who knows the link
     * was withdrawn and a reader who thinks the article was deleted.
     *
     * It is not the only reason: the article itself may have been
     * deleted, or archived. So the message says the link no longer
     * works, which is true either way, rather than guessing.
     */
    if (shareToken && isNotFound(article.error)) {
      return (
        <EmptyState
          title="This link no longer works"
          description="The article cannot be opened through this share link any more. It may have been revoked, or the article may have been deleted."
          action={
            <Link to="/search">
              <Button>Back to search</Button>
            </Link>
          }
        />
      );
    }

    return (
      <EmptyState
        title="The article could not be loaded"
        description={errorMessage(article.error)}
        action={
          <Link to="/search">
            <Button>Back to search</Button>
          </Link>
        }
      />
    );
  }

  if (!article.data) {
    return <NotFoundPanel />;
  }

  const data = article.data;

  /**
   * The permissions here mirror the API's, and they come from the shared
   * package rather than being written out again: an author may revise
   * their own article, an editor or admin may revise anyone's, and
   * deleting is narrower still.
   *
   * The role floor matters as much as the ownership rule. The shared
   * `canEditArticle` answers "may this person revise this article" and
   * says yes to the author whatever their role, because that is the
   * ownership half of the rule. The API asks the other question first:
   * the route carries `admin`, `editor` or `developer`, so a reader who
   * authored the article is refused before the ownership rule is
   * reached. A viewer who was downgraded would otherwise be offered
   * Edit and Publish and be refused by both.
   */
  const canWrite = canContribute(user?.role);
  const canEdit = canWrite && canEditArticle(user?.role, user?.id, data.authorId);
  const mayCurate = canCurate(user?.role);
  const canDelete = canWrite && canDeleteArticle(user?.role, user?.id, data.authorId);

  /**
   * The verdict buttons.
   *
   * An author may not judge their own fix. The count of the readers who
   * confirmed it carries a quarter of the ranking weight, so a verdict
   * from the author is a way of promoting an article rather than a way
   * of describing one. The rule is the shared one, so it is the rule the
   * API enforces and the page cannot offer what the API will refuse.
   */
  const canVerify = canWrite && canVerifyFix(user?.role, user?.id, data.authorId);

  /**
   * Whether this reader may hand the article to somebody else.
   *
   * The same people who may edit it, and only for a `secret` article
   * that is in the knowledge base: a link to a draft or to an archived
   * article would be a way round a decision somebody made.
   */
  const canShare =
    canEdit &&
    data.classification === 'secret' &&
    (data.status === 'published' || data.status === 'outdated');

  const client = clientName(clients, data.clientId);
  const project = projectName(projects.data, data.projectId);

  /**
   * Whether the project list is still on its way.
   *
   * The list is where the project name is looked up, and it is fetched
   * after the article, so there is a moment where the name is unknown
   * for a reason other than the reader's grants. "Restricted" says the
   * reader may not see the project, and saying that before the list has
   * arrived would say it to somebody who may.
   */
  const projectsPending = projects.isLoading;

  return (
    <div data-reading={reading ? 'true' : undefined}>
      {/*
        The way out of reading mode, and the way back to the search.

        In reading mode the article is the whole page, so the way back
        is on the page rather than in the rail: a reader who has scrolled
        into an article should not have to go looking for the switch
        that turned it on.

        The bar sticks to the top of the window, because an article is
        longer than the screen and the switch has to be reachable from
        the bottom of it.
      */}
      {reading ? (
        <div
          data-print="hide"
          className="sticky top-0 z-10 -mx-4 mb-5 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-2 backdrop-blur lg:-mx-8 lg:px-8"
        >
          <Link
            to="/search"
            className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to search
          </Link>
          <ReadingModeToggle reading={reading} onToggle={toggleReading} />
        </div>
      ) : (
        <nav className="mb-3 flex items-center gap-1.5 text-2xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            Knowledge base
          </Link>
          <span aria-hidden="true">/</span>
          <span>Articles</span>
          <span aria-hidden="true">/</span>
          <span className="truncate text-foreground">{data.title}</span>
          <ReadingModeToggle reading={reading} onToggle={toggleReading} className="ml-auto" />
        </nav>
      )}

      {notice && (
        <div
          data-print="hide"
          className="mb-4 rounded-card border border-warning/40 bg-warning/5 px-4 py-3 text-xs text-foreground"
        >
          {notice}
        </div>
      )}

      {/*
        The reader who arrived by a share link.

        They are reading an article they may not be able to reach on their
        own, so the page says why it is in front of them, and says what
        the link does and does not do.
      */}
      {shareToken && (
        <div
          data-print="hide"
          className="mb-4 rounded-card border border-border bg-surface px-4 py-2.5 text-xs text-muted-foreground"
        >
          You opened this article with a share link. The link opens this article only, and its
          body stays hidden until you reveal it.
        </div>
      )}

      {/*
        The article, and beside it the rail with everything about the
        article that is not its body.

        Reading mode takes the rail away: a reader who came here with
        an error wants the fix, not the version history and the
        classification and the client it belongs to. The rail is one
        click away, and the reading-mode button is on the page.
      */}
      <div className={cn('grid gap-6', !reading && 'xl:grid-cols-[minmax(0,1fr)_288px]')}>
        <article className="article-body min-w-0">
          <ArticleHeader article={data} clientName={client} ageInDays={daysSince(data.updatedAt)} />

          {/*
            The address of the article, for the printout.

            A printout is a copy: it has no way back to the article it
            came from. The address is on the page only when the page is
            printed, so it does not crowd the screen.
          */}
          <p className="mt-1 mb-2 hidden text-2xs text-muted-foreground print:block">
            {window.location.origin}/articles/{data.slug}
          </p>

          {data.contentRestricted && (
            <RestrictedNotice actionLabel="Reveal anyway" onReveal={() => setRevealed(true)} />
          )}

          <ArticleBody article={data} />

          {/*
            The console parts of the article column: the verdict buttons,
            the discussion, the other articles about the same failure and
            the way back to the search.

            They are what the page is for on screen, and none of them
            belongs on a printout of the fix.

            A draft has none of them. There is no fix to have worked yet,
            so there is no verdict to give; and there is no article to
            discuss, because nobody but its author and the people curating
            it can open it. Asking a reader to say whether an unpublished
            draft worked is asking them about something they have not been
            given.
          */}
          <div data-print="hide">
            {!isDraft && (
              <VerificationPanel
                article={data}
                canVerify={canVerify}
                mine={verification.data?.mine}
                pendingOutcome={pendingOutcome}
                onRequireNote={setPendingOutcome}
                onCancelNote={() => setPendingOutcome(null)}
              />
            )}

            {!isDraft && (
              <CommentsPanel
                articleId={data.id}
                articleSlug={data.slug}
                comments={comments.data?.comments}
                commentTotal={comments.data?.total}
                notes={verification.data?.notes}
                canComment={canWrite}
                pendingOutcome={pendingOutcome}
                onRecorded={() => setPendingOutcome(null)}
              />
            )}

            {/*
              The other articles about the same failure.

              It is at the bottom, after the fix and the discussion, because
              it is what a reader comes to once they have what they came
              for. A reader who has read the fix and has the answer does
              not need it, and one who has not is not reading the bottom of
              the page.

              A reader who came by a share link is not given it. The link
              opens the one article, and the list is a way into others, so
              showing it would hand out more than the link carries. The
              API says the same thing and sends an empty list, so this is
              the page keeping its half of the rule.
            */}
            {!shared && <RelatedArticles articles={related.data} />}

            <footer className="flex flex-wrap items-center gap-4 border-t border-border pt-4 text-xs">
              <Link to="/search" className="text-primary hover:underline">
                ← Back to search
              </Link>
              <span className="text-2xs text-muted-foreground">
                Created {formatDate(data.createdAt)}
              </span>
            </footer>
          </div>
        </article>

        {!reading && (
          <aside className="h-fit space-y-4 xl:sticky xl:top-4">
            <ArticleActions
              article={data}
              canEdit={canEdit}
              canCurate={mayCurate}
              canDelete={canDelete}
            />

            {canShare && <ShareLinkPanel article={data} clientName={client} />}

            <ArticleSidebar
              key={data.id}
              article={data}
              clientName={client}
              projectName={project}
              projectsPending={projectsPending}
              revisions={revisions.data}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
