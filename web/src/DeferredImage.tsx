import {useEffect, useRef, useState, type ImgHTMLAttributes} from 'react';

/** Keep offscreen decoration URLs out of the browser's preload/lazy threshold. */
export function DeferredImage({src, srcSet, onLoad, onError, ...props}: ImgHTMLAttributes<HTMLImageElement>) {
  const ref = useRef<HTMLImageElement>(null), [near, setNear] = useState(false), [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    if (!('IntersectionObserver' in window)) {setNear(true); return;}
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {setNear(true); observer.disconnect();}
    }, {rootMargin: '80px'});
    observer.observe(ref.current); return () => observer.disconnect();
  }, []);
  return <img {...props} ref={ref} src={near ? src : undefined} srcSet={near ? srcSet : undefined}
    decoding="async" loading="eager" fetchPriority="low" data-image-active={near} data-image-loaded={loaded}
    onLoad={event => {setLoaded(true); onLoad?.(event);}} onError={event => {setLoaded(false); onError?.(event);}}/>;
}
