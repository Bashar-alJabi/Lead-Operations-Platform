import { Component, Suspense, type ReactNode } from 'react';

const words = {
  ar: { text: 'تعذّر عرض هذا الجزء. ما كتبته في الأجزاء الأخرى لا يزال موجودًا. أعد تحميل الصفحة بعد حفظه.', reload: 'إعادة تحميل الصفحة' },
  en: { text: 'This part could not be shown. What you wrote in other parts is still there. Save it, then reload the page.', reload: 'Reload the page' },
  fr: { text: 'Cette partie n’a pas pu être affichée. Ce que vous avez saisi ailleurs est toujours là. Enregistrez-le, puis rechargez la page.', reload: 'Recharger la page' },
};

type Props = { fallback: ReactNode; children: ReactNode; /** A new value tries again, such as the page the person moved to. */ place?: string };

/**
 * Loads one part of the interface. Its files can be missing after an update or a network fault, and the browser cannot
 * ask for them again without a reload. The fault stays in this part, so the rest of the page and its unsaved text remain.
 */
export class PartLoading extends Component<Props, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidUpdate(previous: Props) { if (this.state.failed && previous.place !== this.props.place) this.setState({ failed: false }); }
  override render() {
    if (!this.state.failed) return <Suspense fallback={this.props.fallback}>{this.props.children}</Suspense>;
    const text = words[document.documentElement.lang as keyof typeof words] ?? words.en;
    return <div role="alert" className="error" data-part-failed><p>{text.text}</p>
      <button type="button" className="secondary" onClick={() => location.reload()}>{text.reload}</button></div>;
  }
}
