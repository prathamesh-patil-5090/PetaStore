import { cn } from "cn";

type MaterialIconProps = {
  name: string;
  className?: string;
  filled?: boolean;
  size?: number;
};

export function MaterialIcon({
  name,
  className,
  filled = false,
  size = 18,
}: MaterialIconProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("material-symbols-outlined", filled && "filled", className)}
      style={{ fontSize: size }}
    >
      {name}
    </span>
  );
}
