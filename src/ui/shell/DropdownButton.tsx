import { ChevronDown } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button } from '../components/Button';
import { MenuSurface, type MenuSection } from '../components/Menu';

/** A toolbar button that drops a menu: the tool picker, "+ Add". */
export function DropdownButton({
  icon,
  label,
  tooltip,
  sections,
  menuLabel,
  disabled,
  disabledReason,
  className,
  minWidth = 240,
  children,
}: {
  icon?: ReactNode;
  label: ReactNode;
  tooltip?: string;
  sections: MenuSection[];
  menuLabel: string;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
  minWidth?: number;
  /** Extra content under the menu items (tool options). */
  children?: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  // Whether the menu was open when this press began: then the press closes it, not reopens it.
  const wasOpen = useRef(false);
  const rect = open ? triggerRef.current?.getBoundingClientRect() : undefined;
  return (
    <>
      <Button
        ref={triggerRef}
        icon={icon}
        active={open}
        tooltip={tooltip}
        disabled={disabled}
        disabledReason={disabledReason}
        className={className ? `shellDropdown ${className}` : 'shellDropdown'}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerDown={() => {
          wasOpen.current = open;
        }}
        onClick={() => {
          if (wasOpen.current) {
            wasOpen.current = false;
            return;
          }
          setOpen(true);
        }}
      >
        {label}
        <ChevronDown size={12} className="uiButtonChevron" />
      </Button>
      {open && rect && (
        <MenuSurface
          label={menuLabel}
          anchor={{ top: rect.top, left: rect.left, bottom: rect.bottom + 2, right: rect.right }}
          sections={sections}
          onClose={() => setOpen(false)}
          minWidth={minWidth}
        >
          {children}
        </MenuSurface>
      )}
    </>
  );
}
