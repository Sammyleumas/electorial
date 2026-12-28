import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme.tsx';

interface ThemeToggleProps {
  showLabel?: boolean;
  className?: string;
}

export function ThemeToggle({ showLabel = false, className = '' }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] bg-nuesa-surface hover:bg-[#EEEEE9] dark:bg-[#1F242E] dark:hover:bg-[#29303D] text-nuesa-charcoal dark:text-[#F2F3F5] transition-colors duration-150 cursor-pointer shrink-0 ${
        showLabel ? 'w-full min-h-[44px] px-4 text-sm font-medium justify-between' : 'h-10 w-10'
      } ${className}`}
    >
      {showLabel ? (
        <>
          <span className="inline-flex items-center gap-2">
            {isDark ? (
              <Sun className="w-4 h-4 text-[#FDBA74]" />
            ) : (
              <Moon className="w-4 h-4 text-nuesa-charcoal" />
            )}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </span>
          <span className="text-xs text-nuesa-muted">{isDark ? 'On' : 'Off'}</span>
        </>
      ) : isDark ? (
        <Sun className="w-[18px] h-[18px] text-[#FDBA74]" />
      ) : (
        <Moon className="w-[18px] h-[18px] text-nuesa-charcoal" />
      )}
    </button>
  );
}
