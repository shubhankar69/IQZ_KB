import { Search, X } from 'lucide-react';
import { cn } from '../../lib/cn';

/**
 * A search box for a list that is already on the page.
 *
 * The admin console's lists (the clients, the tags, the users) are the
 * whole knowledge base's, and they are already loaded. There is nothing
 * to ask the server for, so the filter happens here.
 */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** The accessible name of the field. */
  label: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        // The field has its own clear button, so the browser's is hidden.
        className="h-7 w-full rounded-control border border-input bg-card pr-7 pl-7 text-xs text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/20 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear the search"
          aria-label="Clear the search"
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-control p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
