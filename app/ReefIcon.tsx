import {
  ArrowRight, ArrowUpRight, BellRing, Boxes, CalendarClock, ChartNoAxesCombined, ChevronDown, ChevronRight,
  CircleHelp, ClipboardList, ContactRound, FileUp, GalleryVerticalEnd, Gift, LayoutGrid, Link2Off,
  Mail, Menu, MessagesSquare, PackageOpen, PanelsTopLeft, PanelLeft, Plus, Radio, RefreshCw,
  Search, Settings2, ShoppingBag, ShoppingCart, SquareMousePointer, Store, Tags, Waypoints, X,
} from "lucide-react";

const icons = {
  dashboard: LayoutGrid, shipment: PackageOpen, inventory: Boxes, pick: ClipboardList, scheduling: CalendarClock,
  sku: RefreshCw, restock: BellRing, rotation: GalleryVerticalEnd, sale: Tags, recovery: ShoppingCart,
  offers: ShoppingBag, gift: Gift, links: Link2Off, shop: Store, mail: Mail, flows: Waypoints,
  audiences: ContactRound, forms: SquareMousePointer, analytics: ChartNoAxesCombined,
  templates: PanelsTopLeft, settings: Settings2, monitor: MessagesSquare, campaigns: Radio,
  arrow: ArrowRight, launch: ArrowUpRight, right: ChevronRight, down: ChevronDown,
  menu: Menu, close: X, search: Search, panel: PanelLeft, help: CircleHelp, plus: Plus, upload: FileUp,
};

export type IconName = keyof typeof icons;

export function ReefIcon({ name, size = 20 }: { name: IconName; size?: number }) {
  const Icon = icons[name];
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />;
}
