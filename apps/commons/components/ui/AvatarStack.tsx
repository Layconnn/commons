import { UserAvatar } from "@/components/common/UserAvatar";

// Avatars side by side for the people on something (dashboard redesign PRD,
// FR-2), with a "+N" for the rest. They do not overlap: two letters fill a circle
// this small, so any overlap cuts them. The names are read out once, as a list.
export function AvatarStack({ names, max = 4, size = "size-7" }: { names: Array<string | null>; max?: number; size?: string }) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  const label = names.filter(Boolean).join(", ");
  return (
    <span role="img" aria-label={label || `${names.length} people`} className="inline-flex items-center gap-0.5">
      {shown.map((name, index) => (
        <UserAvatar key={`${name}-${index}`} name={name} className={`${size} text-xs`} />
      ))}
      {rest > 0 ? <span aria-hidden="true" className={`grid ${size} place-items-center rounded-full bg-surface-active text-xs font-semibold text-text-secondary`}>+{rest}</span> : null}
    </span>
  );
}
