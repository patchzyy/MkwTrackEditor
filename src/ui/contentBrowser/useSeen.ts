import { useEffect, useRef, useState, type RefObject } from 'react';

const pending = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

/** True once the element has come near the visible part of its scroller; renders wait for it. */
export function useSeen<T extends HTMLElement>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || seen) return;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    observer ??= new IntersectionObserver((hits) => {
      for (const hit of hits) {
        if (hit.isIntersecting) pending.get(hit.target)?.();
      }
    }, { rootMargin: '200px' });
    pending.set(element, () => setSeen(true));
    observer.observe(element);
    return () => {
      observer?.unobserve(element);
      pending.delete(element);
    };
  }, [seen]);
  return [ref, seen];
}
