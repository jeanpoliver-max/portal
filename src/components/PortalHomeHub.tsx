import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Building2,
  CalendarClock,
  Gavel,
  KeyRound,
  LayoutDashboard,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { ROLE_LABELS } from '../services/rbac';
import { PortalUser } from '../types/dashboard';

export type HubModuleId =
  | 'unidades'
  | 'radar'
  | 'institutions'
  | 'partners'
  | 'licitacoes'
  | 'admin'
  | 'master_access';

interface PortalHomeHubProps {
  portalUser: PortalUser;
  unitsCount: number;
  adminUnitsCount: number;
  institutionsCount: number;
  partnersCount: number;
  cloudInitialized: boolean;
  isSyncingCloud: boolean;
  canOpenInstitutions: boolean;
  canOpenLicitacoes: boolean;
  canOpenAdmin: boolean;
  canOpenMasterAccess: boolean;
  onOpenModule: (moduleId: HubModuleId) => void;
  onRefreshCloud: () => void;
}

interface ModuleCardConfig {
  id: HubModuleId;
  title: string;
  description: string;
  meta: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBgClass: string;
  iconTextClass: string;
  hoverBorderClass: string;
}

const HEMERA_LOGO_SRC = `${import.meta.env.BASE_URL}assets/hemera-logo.png`;

export const PortalHomeHub: React.FC<PortalHomeHubProps> = ({
  portalUser,
  unitsCount,
  adminUnitsCount,
  institutionsCount,
  partnersCount,
  cloudInitialized,
  isSyncingCloud,
  canOpenInstitutions,
  canOpenLicitacoes,
  canOpenAdmin,
  canOpenMasterAccess,
  onOpenModule,
  onRefreshCloud,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);

  const firstName = useMemo(() => {
    const clean = (portalUser.nome || '').trim();
    if (!clean) return 'Gestor';
    return clean.split(/\s+/)[0];
  }, [portalUser.nome]);

  const authorizedModules = useMemo<ModuleCardConfig[]>(() => {
    const list: ModuleCardConfig[] = [
      {
        id: 'unidades',
        title: 'Unidades e Projetos',
        description:
          'Acesse o painel completo de cada unidade: indicadores, metas, relatórios, ofícios, contratos e operação.',
        meta: `${unitsCount} ${unitsCount === 1 ? 'unidade liberada' : 'unidades liberadas'} · Consulta e gestão`,
        icon: LayoutDashboard,
        iconBgClass: 'bg-[#e6f2fb]',
        iconTextClass: 'text-[#00609e]',
        hoverBorderClass: 'hover:border-[#00609e]/50',
      },
      {
        id: 'radar',
        title: 'Radar de Prazos',
        description:
          'Monitore vigências, contratos, CNDs e propostas da gestão com filtros isolados por unidade ou empresa.',
        meta: 'Visão consolidada · Identificação por unidade',
        icon: CalendarClock,
        iconBgClass: 'bg-[#e0f3fe]',
        iconTextClass: 'text-[#0277bd]',
        hoverBorderClass: 'hover:border-[#0277bd]/50',
      },
    ];

    if (canOpenInstitutions) {
      list.push(
        {
          id: 'institutions',
          title: 'Instituições',
          description:
            'Gerencie cadastros institucionais, documentos, certidões e acesse diretamente o painel das unidades vinculadas.',
          meta: `${institutionsCount} ${institutionsCount === 1 ? 'instituição' : 'instituições'} · Documentos e CNDs`,
          icon: Building2,
          iconBgClass: 'bg-[#e0ecff]',
          iconTextClass: 'text-[#1d4ed8]',
          hoverBorderClass: 'hover:border-[#1d4ed8]/50',
        },
        {
          id: 'partners',
          title: 'Clientes e Parceiros',
          description:
            'Organize parceiros comerciais e operacionais, contratos vinculados e acesso rápido aos projetos associados.',
          meta: `${partnersCount} ${partnersCount === 1 ? 'registro ativo' : 'registros ativos'} · Vínculos e contratos`,
          icon: Briefcase,
          iconBgClass: 'bg-[#d5f3f7]',
          iconTextClass: 'text-[#0e7490]',
          hoverBorderClass: 'hover:border-[#0e7490]/50',
        }
      );
    }

    if (canOpenLicitacoes) {
      list.push({
        id: 'licitacoes',
        title: 'Licitações e Editais',
        description:
          'Módulo independente para cadastro de editais, credenciamentos, leitura de PDF/IA, pastas do Drive e resumos.',
        meta: 'Gestão centralizada · Acesso restrito Hêmera',
        icon: Gavel,
        iconBgClass: 'bg-[#e2f1f3]',
        iconTextClass: 'text-[#0F4C5C]',
        hoverBorderClass: 'hover:border-[#0F4C5C]/50',
      });
    }

    if (canOpenAdmin) {
      list.push({
        id: 'admin',
        title: 'Operação e Lançamentos',
        description:
          'Atualize metas, produção assistencial e médica, ouvidoria, alertas, contratos e configurações das unidades.',
        meta: `${adminUnitsCount} ${adminUnitsCount === 1 ? 'unidade editável' : 'unidades editáveis'} · Base operacional`,
        icon: ShieldCheck,
        iconBgClass: 'bg-[#e0e7f6]',
        iconTextClass: 'text-[#1e3a8a]',
        hoverBorderClass: 'hover:border-[#1e3a8a]/50',
      });
    }

    return list;
  }, [
    unitsCount,
    institutionsCount,
    partnersCount,
    adminUnitsCount,
    canOpenInstitutions,
    canOpenLicitacoes,
    canOpenAdmin,
  ]);

  const masterModule = useMemo<ModuleCardConfig | null>(() => {
    if (!canOpenMasterAccess) return null;
    const isMaster = portalUser.role === 'master_admin';
    return {
      id: 'master_access',
      title: isMaster ? 'Cadastro Master e Auditoria' : 'Delegar Acessos',
      description: isMaster
        ? 'Gerencie credenciais de acesso por módulo, usuários, validades de sessão e trilha completa de auditoria LGPD.'
        : 'Realize pré-cadastro delegado de operadores e visualizadores dentro do escopo autorizado.',
      meta: isMaster
        ? 'Governança de credenciais · Permissões e auditoria'
        : 'Gestão delegada · Pré-cadastros',
      icon: isMaster ? KeyRound : Users,
      iconBgClass: 'bg-[#dce5ef]',
      iconTextClass: 'text-[#0a2540]',
      hoverBorderClass: 'hover:border-[#0a2540]/50',
    };
  }, [canOpenMasterAccess, portalUser.role]);

  // Split authorized modules symmetrically around the centered Hêmera brand emblem on desktop
  const useFlankedLayout = authorizedModules.length >= 4;
  const leftModules = useFlankedLayout
    ? authorizedModules.slice(0, Math.ceil(authorizedModules.length / 2))
    : [];
  const rightModules = useFlankedLayout
    ? authorizedModules.slice(Math.ceil(authorizedModules.length / 2))
    : [];

  const renderModuleCard = (mod: ModuleCardConfig) => {
    const Icon = mod.icon;
    return (
      <button
        key={mod.id}
        type="button"
        onClick={() => onOpenModule(mod.id)}
        className={`group flex h-full w-full flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00609e] cursor-pointer ${mod.hoverBorderClass}`}
      >
        <div>
          <div className="flex items-start justify-between gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${mod.iconBgClass} ${mod.iconTextClass}`}
            >
              <Icon className="h-5 w-5" />
            </div>
            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#00609e]" />
          </div>
          <h2 className="mt-3.5 font-display text-[15px] font-bold tracking-tight text-slate-900">
            {mod.title}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">{mod.description}</p>
        </div>
        <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] font-medium text-slate-500 tabular-nums">
          {mod.meta}
        </p>
      </button>
    );
  };

  const renderCenterBrandCard = (compact = false) => (
    <div
      className={`flex flex-col items-center justify-between rounded-2xl border border-[#00609e]/20 bg-white text-center shadow-xs ${
        compact ? 'mx-auto w-full max-w-md px-6 py-6' : 'h-full px-6 py-7'
      }`}
    >
      <div className="flex w-full flex-col items-center">
        {!logoFailed ? (
          <img
            src={HEMERA_LOGO_SRC}
            alt="Hêmera Gestão — Governança, Estratégia e Performance"
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed(true)}
            className={`w-auto object-contain select-none ${
              compact ? 'max-h-44 sm:max-h-52' : 'max-h-56 lg:max-h-64'
            }`}
          />
        ) : (
          <div className="flex flex-col items-center py-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#00609e] text-white shadow-sm">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <p className="mt-3 font-display text-xl font-bold tracking-tight text-[#0a2540]">
              HÊMERA GESTÃO
            </p>
            <p className="mt-1 text-[11px] font-medium tracking-wide text-[#00609e]">
              Governança · Estratégia · Performance
            </p>
          </div>
        )}
      </div>

      <div className="mt-5 w-full border-t border-slate-100 pt-4">
        <p className="font-display text-base font-bold text-slate-900">
          Olá, {firstName}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          {ROLE_LABELS[portalUser.role]}
          {portalUser.empresa ? ` · ${portalUser.empresa}` : ''}
        </p>
        <p className="mt-2 text-[11px] text-slate-400 tabular-nums">
          {authorizedModules.length + (masterModule ? 1 : 0)}{' '}
          {authorizedModules.length + (masterModule ? 1 : 0) === 1
            ? 'módulo liberado'
            : 'módulos liberados'}{' '}
          · {cloudInitialized ? 'Nuvem sincronizada' : 'Base local'}
        </p>

        <button
          type="button"
          disabled={isSyncingCloud}
          onClick={onRefreshCloud}
          className="mt-4 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncingCloud ? 'animate-spin' : ''}`} />
          {isSyncingCloud ? 'Atualizando dados...' : 'Atualizar dados da nuvem'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1220px] flex-col justify-center py-2 sm:py-4">
      <div className="mb-6 text-center">
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 text-balance sm:text-2xl">
          Central de Módulos do Portal
        </h1>
        <p className="mx-auto mt-1 max-w-2xl text-xs text-slate-600 sm:text-sm">
          Selecione um módulo abaixo para acessar todas as funções liberadas para o seu perfil.
        </p>
      </div>

      {useFlankedLayout ? (
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_300px_minmax(0,1fr)] lg:gap-5">
          {/* Center Brand Column appears first on mobile, centered on desktop */}
          <div className="order-1 lg:order-2">{renderCenterBrandCard(false)}</div>

          {/* Left Modules Column */}
          <div className="order-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:order-1 lg:grid-cols-1">
            {leftModules.map(renderModuleCard)}
          </div>

          {/* Right Modules Column */}
          <div className="order-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:order-3 lg:grid-cols-1">
            {rightModules.map(renderModuleCard)}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {renderCenterBrandCard(true)}
          <div
            className={`mx-auto grid max-w-4xl grid-cols-1 gap-4 ${
              authorizedModules.length === 1
                ? 'max-w-md'
                : authorizedModules.length === 2
                ? 'sm:grid-cols-2'
                : 'sm:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {authorizedModules.map(renderModuleCard)}
          </div>
        </div>
      )}

      {masterModule && (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => onOpenModule(masterModule.id)}
            className="group flex w-full flex-col justify-between gap-3 rounded-xl border border-[#0a2540]/20 bg-white px-5 py-4 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-[#0a2540]/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a2540] sm:flex-row sm:items-center cursor-pointer"
          >
            <div className="flex items-start gap-3.5 sm:items-center">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${masterModule.iconBgClass} ${masterModule.iconTextClass}`}
              >
                <masterModule.icon className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    {masterModule.title}
                  </h2>
                  <span className="text-[11px] font-medium text-slate-400">·</span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {masterModule.meta}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{masterModule.description}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a2540] whitespace-nowrap shrink-0">
              Abrir módulo
              <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
