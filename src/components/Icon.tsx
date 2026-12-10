import { ICON_PATHS, type IconName as MaterialIconName } from "./iconPaths";
import { NAV_ICON_PATHS, type NavIconName } from "./navIconPaths";

export type IconName = MaterialIconName | NavIconName;

interface IconProps {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 16 }: IconProps) {
  const outlined = name in NAV_ICON_PATHS;
  const path = outlined ? NAV_ICON_PATHS[name as NavIconName] : ICON_PATHS[name as MaterialIconName];
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      style={{ width: size, height: size, flexShrink: 0 }}
      viewBox="0 0 24 24"
      fill={outlined ? "none" : "currentColor"}
      stroke={outlined ? "currentColor" : undefined}
      strokeWidth={outlined ? 1.6 : undefined}
      strokeLinecap={outlined ? "round" : undefined}
      strokeLinejoin={outlined ? "round" : undefined}
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
