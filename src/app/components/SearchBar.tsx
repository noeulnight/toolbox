import { forwardRef, type KeyboardEvent } from "react";

type SearchBarProps = {
  value: string;
  onChange: (value: string) => void;
  onMoveSelection: (offset: number) => void;
  onSelectHighlighted: () => void;
  onEscape: () => void;
};

export const SearchBar = forwardRef<HTMLInputElement, SearchBarProps>(
  function SearchBar(
    {
      value,
      onChange,
      onMoveSelection,
      onSelectHighlighted,
      onEscape,
    }: SearchBarProps,
    ref,
  ) {
    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        onMoveSelection(1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        onMoveSelection(-1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        onSelectHighlighted();
      } else if (event.key === "Escape") {
        event.preventDefault();
        onEscape();
      }
    }

    return (
      <div className="search-input-wrap">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12Zm8 14-3.2-3.2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <input
          ref={ref}
          className="search-input"
          type="search"
          value={value}
          placeholder="Search tools"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          autoFocus
          spellCheck={false}
        />
      </div>
    );
  },
);
