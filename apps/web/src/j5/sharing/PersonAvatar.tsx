import { presentPersonAvatar } from "@t3tools/client-runtime/j5/person-avatar";

import { PROJECT_ICON_COLORS } from "../../projectIconColors";

const SWATCH_BY_COLOR = new Map(
  PROJECT_ICON_COLORS.map((color) => [color.value, color.swatchClassName] as const),
);

const SIZES = {
  xs: "size-5 text-4xs",
  sm: "size-6 text-3xs",
  md: "size-7 text-2xs",
  lg: "size-9 text-xs",
} as const;

/**
 * A person's initials on a colour from their person id, where a picture would go (People and
 * access AC74; pictures wait on a J5 Connect that sends one). Someone with no name yet gets an
 * empty grey circle.
 */
export function PersonAvatar({
  personId,
  name,
  size,
}: {
  /** The person id, or a waiting account's id; `null` from an older server that tells none. */
  readonly personId: string | null;
  readonly name: string | null;
  readonly size: keyof typeof SIZES;
}) {
  const avatar = presentPersonAvatar(personId, name);
  return (
    // Black initials: white reaches at most 4.58:1 on a 500 swatch (1.91 on yellow), black at
    // least 4.59.
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-black ${SIZES[size]} ${avatar === null ? "bg-muted" : SWATCH_BY_COLOR.get(avatar.color)}`}
    >
      {avatar?.initials ?? ""}
    </span>
  );
}
