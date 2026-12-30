import { BookOpenText, Minimize2 } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';

/**
 * The reading-mode control.
 *
 * Reading mode takes the console off the page and sets the article for
 * reading: one column, a comfortable measure, larger type, and nothing
 * beside the text. It is a reading preference rather than a property
 * of the article, so it is remembered between articles.
 *
 * The label says what the button does rather than what the state is:
 * "Reading mode" is a thing to turn on, and "Exit reading mode" is a
 * thing to turn off. A label that changed to describe a state would
 * have to be read to be acted on.
 */
export function ReadingModeToggle({
  reading,
  onToggle,
  className,
}: {
  /** Whether reading mode is on. */
  reading: boolean;
  /** Called to turn it on or off. */
  onToggle: () => void;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onToggle}
      title={
        reading
          ? 'Leave reading mode and show the article with the console around it'
          : 'Read the article on its own: one column, larger type, no rail'
      }
      className={cn(
        'h-6 shrink-0 gap-1 px-1.5 text-2xs text-muted-foreground hover:bg-muted hover:text-foreground',
        className,
      )}
    >
      {reading ? <Minimize2 className="h-3.5 w-3.5" /> : <BookOpenText className="h-3.5 w-3.5" />}
      {reading ? 'Exit reading mode' : 'Reading mode'}
    </Button>
  );
}
