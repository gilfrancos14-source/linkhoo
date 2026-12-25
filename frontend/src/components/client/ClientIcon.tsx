import type { SVGProps } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BedDouble,
  Bell,
  Building2,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  CalendarX2,
  CarTaxiFront,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock3,
  Compass,
  CreditCard,
  Headset,
  Heart,
  House,
  IdCard,
  List,
  ListFilter,
  LoaderCircle,
  Lock,
  LogOut as LogOutIcon,
  Luggage,
  Mail,
  MapPin,
  MapPinned,
  Menu,
  MessageCircle,
  Paperclip,
  Phone,
  RefreshCw,
  Route,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  UserRound,
  Wallet,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Toutes les icônes de l'espace client passent par lucide-react.
 *
 * La table conserve les anciens noms Material Symbols (`favorite`, `local_taxi`,
 * `event_busy`…) pour ne pas avoir à réécrire les tableaux de navigation ni les
 * métadonnées de notifications : un seul endroit décide du pictogramme rendu.
 */
export const CLIENT_ICONS: Record<string, LucideIcon> = {
  // Navigation
  home: House,
  cal: CalendarDays,
  msg: MessageCircle,
  heart: Heart,
  user: UserRound,
  person: UserRound,
  help: CircleHelp,
  building: Building2,
  building2: Building2,
  apartment: Building2,
  luggage: Luggage,
  chat_bubble: MessageCircle,
  favorite: Heart,
  explore: Compass,
  // En-têtes et actions
  menu: Menu,
  close: X,
  expand_more: ChevronDown,
  chevron_left: ChevronLeft,
  chevron_right: ChevronRight,
  arrow_back: ArrowLeft,
  arrow_forward: ArrowRight,
  search: Search,
  filter_list: ListFilter,
  view_list: List,
  refresh: RefreshCw,
  logout: LogOutIcon,
  tune: SlidersHorizontal,
  send: Send,
  attach_file: Paperclip,
  check: Check,
  check_circle: CircleCheck,
  cancel: CircleX,
  pending: Clock3,
  // Statuts et badges
  verified: BadgeCheck,
  verified_user: ShieldCheck,
  badge: IdCard,
  notifications: Bell,
  local_taxi: CarTaxiFront,
  payments: Wallet,
  event_available: CalendarCheck2,
  event_busy: CalendarX2,
  event_upcoming: CalendarClock,
  progress_activity: LoaderCircle,
  // Lieux, dates, contacts
  location_on: MapPin,
  my_location: MapPinned,
  calendar_today: CalendarDays,
  calendar_month: Calendar,
  schedule: Clock3,
  route: Route,
  call: Phone,
  mail: Mail,
  hotel: BedDouble,
  bed: BedDouble,
  credit_card: CreditCard,
  support_agent: Headset,
  lock: Lock,
  // Métriques
  star: Star,
  analytics: ChartNoAxesCombined,
  bolt: Zap,
};

interface ClientIconProps extends Omit<SVGProps<SVGSVGElement>, 'fill'> {
  /** Nom Material Symbols historique ou identifiant de sprite lisible. */
  name: string;
  className?: string;
  /** Variante pleine (étoile, cœur actif…) : remplace `FILL 1`. */
  filled?: boolean;
  /** `1em` par défaut pour continuer à suivre les classes `text-title-*`. */
  size?: number | string;
}

export default function ClientIcon({
  name,
  className = '',
  filled = false,
  size = '1em',
  ...rest
}: ClientIconProps) {
  const Icon = CLIENT_ICONS[name] ?? CircleHelp;
  return (
    <Icon
      className={`client-icon shrink-0 ${className}`.trim()}
      size={size}
      strokeWidth={1.8}
      fill={filled ? 'currentColor' : 'none'}
      aria-hidden="true"
      {...rest}
    />
  );
}
