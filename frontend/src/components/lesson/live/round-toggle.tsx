/** A round on/off button with an icon, for the controls under the live conversation. */
export function RoundToggle({
  label,
  pressed,
  onClick,
  icon,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      className={`inline-flex size-12 items-center justify-center rounded-full transition-colors ${
        pressed ? "bg-ink text-paper" : "bg-surface text-ink hover:bg-line"
      }`}
    >
      {icon}
    </button>
  );
}
