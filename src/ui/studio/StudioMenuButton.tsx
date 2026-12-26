import { useRef, useState, type ReactNode } from 'react';
import { Button, MenuSurface, type ButtonSize, type ButtonVariant, type MenuSection } from '../components';

/** A button that drops a menu: Open, Export's arrow, the viewport's Lit and Show. */
export function StudioMenuButton({
  icon,
  label,
  tooltip,
  sections,
  menuLabel,
  size = 'sm',
  variant,
  align = 'start',
  disabled,
  className,
  minWidth = 220,
}: {
  icon?: ReactNode;
  label?: ReactNode;
  tooltip?: string;
  sections: MenuSection[];
  menuLabel: string;
  size?: ButtonSize;
  variant?: ButtonVariant;
  align?: 'start' | 'end';
  disabled?: boolean;
  className?: string;
  minWidth?: number;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  // Whether the menu was open when this press began: then the press closes it, not reopens it.
  const wasOpen = useRef(false);
  const rect = open ? triggerRef.current?.getBoundingClientRect() : undefined;
  const close = () => setOpen(false);
  return (
    <>
      <Button
        ref={triggerRef}
        icon={icon}
        size={size}
        variant={variant}
        active={open}
        caret
        tooltip={tooltip}
        disabled={disabled}
        className={className}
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
      </Button>
      {open && rect && (
        <MenuSurface
          label={menuLabel}
          anchor={{ top: rect.top, left: rect.left, bottom: rect.bottom + 2, right: rect.right }}
          sections={sections}
          onClose={close}
          align={align}
          minWidth={minWidth}
        />
      )}
    </>
  );
}
