import { Plus } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { UserRole } from '../domain/dispatch';

export type AppSection = 'inicio' | 'operacion' | 'perfiles' | 'piloto' | 'tts_lab';

interface TopNavProps {
  activeSection: AppSection;
  activeRole?: UserRole;
  showTtsLab?: boolean;
  onNavigate: (section: AppSection) => void;
  onOpenCreateOrder: () => void;
}

const BASE_NAV_ITEMS: { id: AppSection; label: string; adminOnly?: boolean }[] = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'operacion', label: 'Operación' },
  { id: 'perfiles', label: 'Perfiles' },
  { id: 'piloto', label: 'Piloto' },
  { id: 'tts_lab', label: 'Lab Voz', adminOnly: true },
];

export function TopNav({
  activeSection,
  activeRole = 'admin',
  showTtsLab,
  onNavigate,
  onOpenCreateOrder,
}: TopNavProps) {
  const allowTtsLab = showTtsLab ?? activeRole === 'admin';
  const navItems = BASE_NAV_ITEMS.filter((item) => !item.adminOnly || allowTtsLab);

  return (
    <header className="sticky top-0 z-30 border-b border-[#16233B] bg-[#05070B]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:gap-8 sm:px-6 sm:py-3 lg:px-8">
        {/* Zona 1: Isotipo y marca en una línea */}
        <button
          type="button"
          onClick={() => onNavigate('inicio')}
          className="cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8]"
          aria-label="Ir al inicio de Delivery Plus"
        >
          <BrandLogo size="md" />
        </button>

        {/* Zona 2: Enlaces simples de una línea */}
        <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-7">
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`cursor-pointer whitespace-nowrap shrink-0 border-b-2 py-1 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#38BDF8] ${
                  isActive
                    ? 'border-[#38BDF8] text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zona 3: 1 acción principal */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenCreateOrder}
            className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Crear envío</span>
          </button>
        </div>
      </div>

      {/* Navegación móvil compacta */}
      <nav
        aria-label="Navegación móvil"
        className="flex md:hidden items-center justify-around border-t border-[#16233B] bg-[#070C16] px-2 py-1.5"
      >
        {navItems.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`cursor-pointer whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                isActive ? 'bg-[#0F1E38] text-[#38BDF8]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
