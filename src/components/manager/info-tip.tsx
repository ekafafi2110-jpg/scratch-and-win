type InfoTipProps = { label: string; children: string };

export function InfoTip({ label, children }: InfoTipProps) {
  return (
    <details className="info-tip">
      <summary aria-label={`معلومات: ${label}`} title={`معلومات: ${label}`}>ⓘ</summary>
      <span role="note">{children}</span>
    </details>
  );
}
