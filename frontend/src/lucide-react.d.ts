// Déclarer une interface pour les props des icônes lucide
export interface LucideIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number;
  strokeWidth?: number;
  color?: string;
}