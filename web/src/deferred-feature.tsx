import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {Component, lazy, Suspense, useState, type ComponentType, type ReactNode} from 'react';

class FeatureBoundary extends Component<{onRetry: () => void; children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() {return {failed: true};}
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert"><p>{t("工作区暂时无法加载，请重试。")}</p><button onClick={() => {
      this.props.onRetry(); this.setState({failed: false});
    }}>{t("重试加载")}</button></div>;
  }
}

// Only fetch a feature when React first mounts it. A failed download can be
// retried without reloading the page or replacing the controller/project.
export function deferFeature<Props extends object>(load: () => Promise<{default: ComponentType<Props>}>) {
  return function DeferredFeature(props: Props) {
    useLocale();
    const [Feature, setFeature] = useState(() => lazy(load));
    return <FeatureBoundary onRetry={() => setFeature(() => lazy(load))}>
      <Suspense fallback={<div role="status" className="web-deferred-loading"><span className="web-deferred-orb" aria-hidden="true"/><span className="hint">{t("正在加载工具…")}</span></div>}><Feature {...props}/></Suspense>
    </FeatureBoundary>;
  };
}
