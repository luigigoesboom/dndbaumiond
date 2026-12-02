// One icon family: 24px grid, 1.75 stroke, square caps. Decorative (aria-hidden); buttons carry the label.
import type { SVGProps } from 'react';

function Icon({ children, ...rest }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
);

export const BackIcon = () => (
  <Icon>
    <path d="M15 5l-7 7 7 7" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Icon>
);

/** A d20 seen face-on: hexagon outline with the inner triangle. */
export const D20Icon = () => (
  <Icon>
    <path d="M12 2.5l8.5 4.9v9.2L12 21.5l-8.5-4.9V7.4z" />
    <path d="M12 7l4.5 8h-9z" />
    <path d="M12 2.5V7M3.5 7.4L7.5 15M20.5 7.4L16.5 15M7.5 15L12 21.5 16.5 15" />
  </Icon>
);

export const MoonIcon = () => (
  <Icon>
    <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />
  </Icon>
);

export const CampfireIcon = () => (
  <Icon>
    <path d="M12 3c2.5 3 4 5 4 7.5a4 4 0 01-8 0C8 9 9 8 10 7c0 1.5.8 2.5 2 3 0-2.5-.5-4.5 0-7z" />
    <path d="M4 20l16-3M4 17l16 3" />
  </Icon>
);

/** Crossed swords, for weapon attacks. */
export const SwordsIcon = () => (
  <Icon>
    <path d="M4 4l11 11M15 15l2 2M17 13l-4 4M19 19l1 1" />
    <path d="M20 4L9 15M9 15l-2 2M7 13l4 4M5 19l-1 1" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6" />
  </Icon>
);

export const ForwardIcon = () => (
  <Icon>
    <path d="M9 5l7 7-7 7" />
  </Icon>
);

export const ChevronDownIcon = () => (
  <Icon>
    <path d="M6 9l6 6 6-6" />
  </Icon>
);

/** Solid pointer for "this one" (the current turn). */
export const PointerIcon = () => (
  <Icon fill="currentColor" stroke="none">
    <path d="M8 5v14l11-7z" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon fill="currentColor" stroke="none">
    <circle cx="5.5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="18.5" cy="12" r="1.6" />
  </Icon>
);

export const CheckIcon = () => (
  <Icon>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);

export const StarIcon = () => (
  <Icon fill="currentColor" stroke="none">
    <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
  </Icon>
);

export const LevelUpIcon = () => (
  <Icon>
    <path d="M12 20V6M6.5 11.5L12 6l5.5 5.5M5 3h14" />
  </Icon>
);

/** A heater shield, for armour class. */
export const ShieldIcon = () => (
  <Icon>
    <path d="M12 3l7.5 2.8v5.7c0 4.5-3.1 7.9-7.5 9.5-4.4-1.6-7.5-5-7.5-9.5V5.8z" />
  </Icon>
);

export const EyeIcon = () => (
  <Icon>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

export const EyeOffIcon = () => (
  <Icon>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <path d="M4 4l16 16" />
  </Icon>
);

export const SoundIcon = () => (
  <Icon>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" />
  </Icon>
);

export const MuteIcon = () => (
  <Icon>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M16 9.5l5 5M21 9.5l-5 5" />
  </Icon>
);

/** A one-armed bandit: three reels and a lever. */
export const SlotsIcon = () => (
  <Icon>
    <path d="M3 6.5h14v13H3z" />
    <path d="M5.5 10h2.25v5H5.5zM8.9 10h2.25v5H8.9zM12.25 10h2.25v5h-2.25z" />
    <path d="M17 13.5h2.5V7" />
    <circle cx="19.5" cy="5" r="1.5" />
  </Icon>
);

/* ---------- Notebook editor ---------- */

export const UndoIcon = () => (
  <Icon>
    <path d="M9 5L4.5 9.5 9 14M4.5 9.5H15a4.5 4.5 0 010 9h-3" />
  </Icon>
);

export const RedoIcon = () => (
  <Icon>
    <path d="M15 5l4.5 4.5L15 14M19.5 9.5H9a4.5 4.5 0 000 9h3" />
  </Icon>
);

export const AlignLeftIcon = () => (
  <Icon>
    <path d="M4 6h16M4 10h10M4 14h16M4 18h10" />
  </Icon>
);

export const AlignCenterIcon = () => (
  <Icon>
    <path d="M4 6h16M7 10h10M4 14h16M7 18h10" />
  </Icon>
);

export const AlignRightIcon = () => (
  <Icon>
    <path d="M4 6h16M10 10h10M4 14h16M10 18h10" />
  </Icon>
);

export const ChecklistIcon = () => (
  <Icon>
    <path d="M3.5 7l2 2L9 5M12 7h8.5M4 14h4.5v4.5H4zM12 16.5h8.5" />
  </Icon>
);

export const QuoteIcon = () => (
  <Icon>
    <path d="M4.5 11.5h4.5V17H4.5zM4.5 11.5C4.5 8.5 6 6.8 9 6M14 11.5h4.5V17H14zM14 11.5c0-3 1.5-4.7 4.5-5.5" />
  </Icon>
);

export const InfoIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.5v1" />
  </Icon>
);

export const WarningIcon = () => (
  <Icon>
    <path d="M12 3.5l9 16H3z" />
    <path d="M12 9.5v4.5M12 16v1.5" />
  </Icon>
);

/** Four-point star: secrets, features. */
export const SparkleIcon = () => (
  <Icon>
    <path d="M12 5c.9 4.6 2.4 6.1 7 7-4.6.9-6.1 2.4-7 7-.9-4.6-2.4-6.1-7-7 4.6-.9 6.1-2.4 7-7z" />
  </Icon>
);

export const ImageIcon = () => (
  <Icon>
    <path d="M3.5 5h17v14h-17z" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="M3.5 17l5-5 4 4 2.5-2.5 5.5 5.5" />
  </Icon>
);

export const TableIcon = () => (
  <Icon>
    <path d="M3.5 5h17v14h-17zM3.5 10h17M3.5 14.5h17M9.5 5v14M15 5v14" />
  </Icon>
);

export const LinkIcon = () => (
  <Icon>
    <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
  </Icon>
);

/** A struck-through T: clear formatting. */
export const ClearFormatIcon = () => (
  <Icon>
    <path d="M6 5h11M11.5 5L9 15.5M15 14l5 5M20 14l-5 5" />
  </Icon>
);

export const FloatLeftIcon = () => (
  <Icon>
    <path d="M4 5h7v7H4zM14 6h6M14 10h6M4 15h16M4 19h16" />
  </Icon>
);

export const FloatRightIcon = () => (
  <Icon>
    <path d="M13 5h7v7h-7zM4 6h6M4 10h6M4 15h16M4 19h16" />
  </Icon>
);

export const CenterBlockIcon = () => (
  <Icon>
    <path d="M6 5h12v9H6zM4 18h16" />
  </Icon>
);

export const FullWidthIcon = () => (
  <Icon>
    <path d="M3 6h18v12H3zM7 12h10M9 10l-2 2 2 2M15 10l2 2-2 2" />
  </Icon>
);

export const PencilIcon = () => (
  <Icon>
    <path d="M4 20l1-4.5L15.5 5 19 8.5 8.5 19zM13.5 7l3.5 3.5" />
  </Icon>
);

export const ExpandIcon = () => (
  <Icon>
    <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
  </Icon>
);

/* ---------- Notebook section icons ---------- */

export const MailIcon = () => (
  <Icon>
    <path d="M3.5 5.5h17v13h-17zM3.5 6l8.5 7 8.5-7" />
  </Icon>
);

export const PersonIcon = () => (
  <Icon>
    <circle cx="12" cy="7.75" r="3.75" />
    <path d="M5 20.5c.5-4 3.3-6.5 7-6.5s6.5 2.5 7 6.5" />
  </Icon>
);

export const HouseIcon = () => (
  <Icon>
    <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5" />
  </Icon>
);

export const SkullIcon = () => (
  <Icon>
    <path d="M12 3.5c-4.4 0-7.5 3-7.5 7 0 2.4 1.1 4.2 3 5.3V20h9v-4.2c1.9-1.1 3-2.9 3-5.3 0-4-3.1-7-7.5-7z" />
    <circle cx="9" cy="11" r="1.5" />
    <circle cx="15" cy="11" r="1.5" />
    <path d="M10.5 16.5V20M13.5 16.5V20" />
  </Icon>
);

export const CrownIcon = () => (
  <Icon>
    <path d="M3.5 8l4.5 4.5L12 6l4 6.5L20.5 8 19 18H5z" />
  </Icon>
);

export const FlagIcon = () => (
  <Icon>
    <path d="M5 21V4M5 4.5h12l-2.5 4 2.5 4H5" />
  </Icon>
);

export const GemIcon = () => (
  <Icon>
    <path d="M12 3l9 9-9 9-9-9zM12 7.5l4.5 4.5-4.5 4.5L7.5 12z" />
  </Icon>
);

export const FlaskIcon = () => (
  <Icon>
    <path d="M9 3.5h6M10.5 3.5v6L5 20h14L13.5 9.5v-6M7.5 15.5h9" />
  </Icon>
);

export const MusicIcon = () => (
  <Icon>
    <path d="M9 17.5V5.5l10-2v12" />
    <circle cx="6.5" cy="17.5" r="2.5" />
    <circle cx="16.5" cy="15.5" r="2.5" />
  </Icon>
);

export const ScalesIcon = () => (
  <Icon>
    <path d="M12 4v16M8 20h8M5 7h14M5 7l-2.5 6h5zM19 7l-2.5 6h5z" />
  </Icon>
);
