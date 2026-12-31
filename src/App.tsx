import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  Activity,
  AlertOctagon,
  ArrowLeftRight,
  Briefcase,
  Building2,
  CalendarClock,
  ClipboardList,
  FileText,
  Gavel,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareHeart,
  RefreshCw,
  ShieldCheck,
  Stamp,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { FilterBar } from './components/FilterBar';
import { LoginScreen } from './components/LoginScreen';
import { PUBLIC_TOPICS, PublicDashboard } from './components/PublicDashboard';
import { UnitSelectorView } from './components/UnitSelectorView';

const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);
const InstitutionsModule = lazy(() =>
  import('./components/InstitutionsModule').then((m) => ({ default: m.InstitutionsModule }))
);
const LgpdPage = lazy(() =>
  import('./components/LgpdPage').then((m) => ({ default: m.LgpdPage }))
);
const MasterAccessPanel = lazy(() =>
  import('./components/MasterAccessPanel').then((m) => ({ default: m.MasterAccessPanel }))
);
const RadarPrazosView = lazy(() =>
  import('./components/RadarPrazosView').then((m) => ({ default: m.RadarPrazosView }))
);
const AdminLicitacoesTab = lazy(() =>
  import('./components/admin/AdminLicitacoesTab').then((m) => ({
    default: m.AdminLicitacoesTab,
  }))
);
import { auth, signOutAdmin } from './firebase';
import {
  LGPD_CURRENT_VERSION,
  recordAuditEvent,
} from './services/auditLogs';
import {
  deleteUnitFromCloud,
  describeFirestoreSyncError,
  loadUnitContractsOnlyFromCloud,
  loadUnitHeadersFromCloud,
  loadUnitSubcollectionsFromCloud,
  publishAllUnitsToCloud,
  syncUnitDiffToCloud,
} from './services/firestoreSync';
import { listAuthorizedInstitutions } from './services/institutions';
import {
  ROLE_LABELS,
  acceptLgpdTerms,
  canUserAccessActivityReports,
  canUserAccessInstitutions,
  canUserAccessLicitacoes,
  canUserOpenAdminArea,
  clearMustChangePasswordFlag,
  getEffectiveUnitPermissions,
  isPortalUserActiveAndValid,
  resolvePortalSession,
} from './services/rbac';
import {
  DEFAULT_UNIT_ID,
  loadMultiUnitStore,
  normalizeUnitDatabase,
  saveMultiUnitStore,
} from './services/storage';
import {
  AdminSectionId,
  AuditEventType,
  DashboardDatabase,
  DashboardUnitDatabase,
  FilterState,
  Institution,
  MultiUnitStore,
  PortalUser,
  PublicTopicId,
} from './types/dashboard';
import {
  deriveTemporalFields,
  evaluateProjetoVigencia,
  getProjetoFaseLabel,
  getProjetoTipoLabel,
} from './utils/temporal';
import { generateDashboardPdfReport, PdfReportPayload } from './utils/pdfReport';

const DEFAULT_FILTERS: FilterState = {
  ano: 'todos',
  semestre: 'todos',
  mes: 'todos',
  dia: 'todos',
  sazonalidade_id: 'todas',
};

const TOPIC_ICONS: Record<PublicTopicId, React.ComponentType<{ className?: string }>> = {
  resumo_executivo: LayoutDashboard,
  visao_mensal: CalendarClock,
  producao_assistencial: Activity,
  servicos_agenda: Stethoscope,
  producao_medica: UserCheck,
  ouvidoria: MessageSquareHeart,
  educacao_permanente: GraduationCap,
  alertas_encaminhamentos: AlertOctagon,
  contratos: FileText,
  oficios_protocolos: Stamp,
  relatorio_atividades: ClipboardList,
};

function isLgpdUrl(): boolean {
  try {
    const path = window.location.pathname.toLowerCase();
    const search = window.location.search.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    return path.endsWith('/lgpd') || search.includes('rota=lgpd') || hash.includes('lgpd');
  } catch {
    return false;
  }
}

function readUnitFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('unidade');
    return val ? val.trim() : null;
  } catch {
    return null;
  }
}

function updateUrlUnitParam(unitId: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (unitId) {
      url.searchParams.set('unidade', unitId);
    } else {
      url.searchParams.delete('unidade');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignorar restrições de sandbox
  }
}

export default function App() {
  const [store, setStore] = useState<MultiUnitStore>({
    version: 2,
    units: [],
  });
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [adminUnitId, setAdminUnitId] = useState<string>(DEFAULT_UNIT_ID);
  const [adminInitialTab, setAdminInitialTab] =
    useState<AdminSectionId>('indicadores_meta');
  const [pendingAdminEditUnitId, setPendingAdminEditUnitId] = useState<string | null>(null);
  const [pendingInstitutionId, setPendingInstitutionId] = useState<string | null>(null);
  const [authorizedInstitutions, setAuthorizedInstitutions] = useState<Institution[]>([]);

  const [cloudInitialized, setCloudInitialized] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [hydratedUnitIds, setHydratedUnitIds] = useState<string[]>([]);
  const [hydratingUnitId, setHydratingUnitId] = useState<string | null>(null);

  const [authChecking, setAuthChecking] = useState(true);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [portalUser, setPortalUser] = useState<PortalUser | null>(null);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const [pendingEmailVerifyUser, setPendingEmailVerifyUser] = useState<User | null>(null);
  const [showLgpdRoute, setShowLgpdRoute] = useState<boolean>(() => isLgpdUrl());

  const [activeView, setActiveView] = useState<
    'portal' | 'admin' | 'master_access' | 'institutions' | 'partners' | 'radar' | 'licitacoes'
  >('portal');
  const [masterInitialSubTab, setMasterInitialSubTab] = useState<'usuarios' | 'auditoria'>(
    'usuarios'
  );
  const [activeTopic, setActiveTopic] = useState<PublicTopicId>('resumo_executivo');
  const [filters, setFilters] = useState<FilterState>({
    ...DEFAULT_FILTERS,
    ano: 2026,
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const pdfBuilderRef = useRef<(() => PdfReportPayload) | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;
  const cloudInitializedRef = useRef(cloudInitialized);
  cloudInitializedRef.current = cloudInitialized;
  const hydratedUnitIdsRef = useRef<Set<string>>(new Set());
  const contractsLoadedUnitIdsRef = useRef<Set<string>>(new Set());
  const hydratingPromisesRef = useRef<Map<string, Promise<DashboardUnitDatabase | null>>>(
    new Map()
  );
  const lastLoggedPageRef = useRef<string>('');
  const portalUserRef = useRef<PortalUser | null>(null);
  portalUserRef.current = portalUser;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 4000);
  }, []);

  const navigateToLgpd = useCallback(() => {
    setShowLgpdRoute(true);
    try {
      const url = new URL(window.location.href);
      if (!url.pathname.toLowerCase().endsWith('/lgpd')) {
        url.searchParams.set('rota', 'lgpd');
        window.history.pushState({}, '', `${url.pathname}${url.search}`);
      }
    } catch {
      // Ignore sandbox history errors
    }
  }, []);

  const exitLgpdRoute = useCallback(() => {
    setShowLgpdRoute(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('rota');
      const cleanPath = url.pathname.toLowerCase().endsWith('/lgpd')
        ? url.pathname.slice(0, -5) || '/'
        : url.pathname;
      window.history.replaceState({}, '', `${cleanPath}${url.search}`);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setShowLgpdRoute(isLgpdUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const ensureUnitHydrated = useCallback(
    async (
      unitId: string,
      options?: { force?: boolean; unitOverride?: DashboardUnitDatabase }
    ): Promise<DashboardUnitDatabase | null> => {
      const target =
        options?.unitOverride || storeRef.current.units.find((u) => u.id === unitId);
      if (!target) return null;
      if (!cloudInitializedRef.current && !options?.force) {
        if (!hydratedUnitIdsRef.current.has(unitId)) {
          hydratedUnitIdsRef.current.add(unitId);
          contractsLoadedUnitIdsRef.current.add(unitId);
          setHydratedUnitIds(Array.from(hydratedUnitIdsRef.current));
        }
        return target;
      }
      if (!options?.force && hydratedUnitIdsRef.current.has(unitId)) {
        return target;
      }

      const inFlight = hydratingPromisesRef.current.get(unitId);
      if (inFlight && !options?.force) {
        return inFlight;
      }

      const promise = (async () => {
        setHydratingUnitId(unitId);
        try {
          const hydrated = await loadUnitSubcollectionsFromCloud(target);
          setStore((curr) => {
            const nextUnits = curr.units.map((u) =>
              u.id === unitId
                ? {
                    ...u,
                    sazonalidades: hydrated.sazonalidades,
                    indicadores_meta: hydrated.indicadores_meta,
                    producao_especialidades: hydrated.producao_especialidades,
                    producao_medica: hydrated.producao_medica,
                    ouvidoria: hydrated.ouvidoria,
                    alertas_encaminhamentos: hydrated.alertas_encaminhamentos,
                    contratos: hydrated.contratos,
                  }
                : u
            );
            return { ...curr, units: nextUnits };
          });
          hydratedUnitIdsRef.current.add(unitId);
          contractsLoadedUnitIdsRef.current.add(unitId);
          setHydratedUnitIds(Array.from(hydratedUnitIdsRef.current));
          return hydrated;
        } catch (err) {
          console.error(`Erro ao carregar subcoleções da unidade ${unitId}:`, err);
          showToast('Não foi possível carregar os registros desta unidade agora.');
          return null;
        } finally {
          hydratingPromisesRef.current.delete(unitId);
          setHydratingUnitId((curr) => (curr === unitId ? null : curr));
        }
      })();

      hydratingPromisesRef.current.set(unitId, promise);
      return promise;
    },
    [showToast]
  );

  const refreshUnitsForUser = useCallback(
    async (userObj: PortalUser, notify = false) => {
      if (!isPortalUserActiveAndValid(userObj)) {
        setStore({ version: 2, units: [] });
        hydratedUnitIdsRef.current = new Set();
        contractsLoadedUnitIdsRef.current = new Set();
        setHydratedUnitIds([]);
        return;
      }
      setIsSyncingCloud(true);
      try {
        const res = await loadUnitHeadersFromCloud(userObj);
        setCloudInitialized(res.initialized);
        cloudInitializedRef.current = res.initialized;

        let loadedUnits: DashboardUnitDatabase[] = [];
        if (res.initialized && res.units.length > 0) {
          loadedUnits = res.units.filter(
            (u) => getEffectiveUnitPermissions(userObj, u.id).can_view
          );
          hydratedUnitIdsRef.current = new Set();
          contractsLoadedUnitIdsRef.current = new Set();
          setHydratedUnitIds([]);
        } else if (!res.initialized && userObj.role === 'master_admin') {
          loadedUnits = loadMultiUnitStore().units;
          hydratedUnitIdsRef.current = new Set(loadedUnits.map((u) => u.id));
          contractsLoadedUnitIdsRef.current = new Set(loadedUnits.map((u) => u.id));
          setHydratedUnitIds(loadedUnits.map((u) => u.id));
        }

        const nextStore: MultiUnitStore = {
          version: storeRef.current.version,
          units: loadedUnits,
        };
        setStore(nextStore);
        storeRef.current = nextStore;

        const urlUnit = readUnitFromUrl();
        let immediateHydrateUnit: DashboardUnitDatabase | undefined;
        if (urlUnit && loadedUnits.some((u) => u.id === urlUnit)) {
          setSelectedUnitId(urlUnit);
          setAdminUnitId(urlUnit);
          immediateHydrateUnit = loadedUnits.find((u) => u.id === urlUnit);
        } else if (loadedUnits.length > 0) {
          setAdminUnitId((prev) =>
            loadedUnits.some((u) => u.id === prev) ? prev : loadedUnits[0].id
          );
          setSelectedUnitId((prev) => {
            const validPrev = prev && loadedUnits.some((u) => u.id === prev) ? prev : null;
            if (validPrev) {
              immediateHydrateUnit = loadedUnits.find((u) => u.id === validPrev);
            }
            return validPrev;
          });
        } else {
          setSelectedUnitId(null);
          updateUrlUnitParam(null);
        }

        if (res.initialized && immediateHydrateUnit) {
          await ensureUnitHydrated(immediateHydrateUnit.id, {
            force: true,
            unitOverride: immediateHydrateUnit,
          });
        }

        if (notify) {
          showToast(
            res.initialized
              ? 'Unidades autorizadas atualizadas da nuvem.'
              : 'Base inicial pronta para publicação em nuvem.'
          );
        }
      } catch (err) {
        if (notify) {
          const msg = err instanceof Error ? err.message : '';
          showToast(
            msg.includes('Quota exceeded')
              ? 'Limite diário do Firestore atingido.'
              : 'Não foi possível carregar as unidades da nuvem agora.'
          );
        }
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [ensureUnitHydrated, showToast]
  );

  // Hidratação sob demanda ao abrir uma unidade no painel público ou na operação
  useEffect(() => {
    if (!cloudInitialized || !portalUser) return;
    if (selectedUnitId && store.units.some((u) => u.id === selectedUnitId)) {
      if (!hydratedUnitIdsRef.current.has(selectedUnitId)) {
        void ensureUnitHydrated(selectedUnitId);
      }
    }
  }, [cloudInitialized, ensureUnitHydrated, portalUser, selectedUnitId, store.units]);

  useEffect(() => {
    if (!cloudInitialized || !portalUser || activeView !== 'admin') return;
    if (adminUnitId && store.units.some((u) => u.id === adminUnitId)) {
      if (!hydratedUnitIdsRef.current.has(adminUnitId)) {
        void ensureUnitHydrated(adminUnitId);
      }
    }
  }, [activeView, adminUnitId, cloudInitialized, ensureUnitHydrated, portalUser, store.units]);

  // Hidratação leve apenas de contratos quando o usuário acessa o Radar de Prazos
  useEffect(() => {
    if (!cloudInitialized || !portalUser || activeView !== 'radar') return;
    const pendingUnits = store.units.filter(
      (u) => !contractsLoadedUnitIdsRef.current.has(u.id)
    );
    if (pendingUnits.length === 0) return;

    let cancelled = false;
    void (async () => {
      const results = await Promise.allSettled(
        pendingUnits.map(async (u) => ({
          unitId: u.id,
          contratos: await loadUnitContractsOnlyFromCloud(u.id),
        }))
      );
      if (cancelled) return;
      const loadedMap = new Map<string, DashboardUnitDatabase['contratos']>();
      results.forEach((res) => {
        if (res.status === 'fulfilled') {
          loadedMap.set(res.value.unitId, res.value.contratos);
          contractsLoadedUnitIdsRef.current.add(res.value.unitId);
        }
      });
      if (loadedMap.size > 0) {
        setStore((curr) => ({
          ...curr,
          units: curr.units.map((u) => {
            const loaded = loadedMap.get(u.id);
            return loaded ? { ...u, contratos: loaded } : u;
          }),
        }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeView, cloudInitialized, portalUser, store.units]);

  const authenticateUserSession = useCallback(
    async (firebaseUser: User, recordAudit = true) => {
      setAuthChecking(true);
      setBlockedMessage(null);
      setPendingEmailVerifyUser(null);
      try {
        const res = await resolvePortalSession(firebaseUser, recordAudit);
        if (!res.ok) {
          setPortalUser(null);
          setStore({ version: 2, units: [] });
          setSelectedUnitId(null);
          setActiveView('portal');
          if (res.reason === 'email_unverified') {
            setPendingEmailVerifyUser(firebaseUser);
          } else {
            setBlockedMessage(res.message);
          }
          return;
        }
        setPortalUser(res.portalUser);
        if (!res.portalUser.must_change_password) {
          await refreshUnitsForUser(res.portalUser, false);
        }
      } catch {
        setPortalUser(null);
        setStore({ version: 2, units: [] });
        setBlockedMessage(
          'Não foi possível validar suas permissões de acesso agora. Verifique sua conexão e tente novamente.'
        );
      } finally {
        setAuthChecking(false);
      }
    },
    [refreshUnitsForUser]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (!user) {
        setPortalUser(null);
        setPendingEmailVerifyUser(null);
        setStore({ version: 2, units: [] });
        hydratedUnitIdsRef.current = new Set();
        contractsLoadedUnitIdsRef.current = new Set();
        hydratingPromisesRef.current.clear();
        setHydratedUnitIds([]);
        setSelectedUnitId(null);
        setActiveView('portal');
        lastLoggedPageRef.current = '';
        setAuthChecking(false);
        return;
      }
      void authenticateUserSession(user, true);
    });
    return unsub;
  }, [authenticateUserSession]);

  // Verificação contínua de expiração de acesso em sessão aberta
  const enforceActiveSessionOrLogout = useCallback((): boolean => {
    const current = portalUserRef.current;
    if (!current) return false;
    if (!isPortalUserActiveAndValid(current)) {
      const expiredNow = current.status === 'ativo';
      void recordAuditEvent({
        actor: current,
        event_type: expiredNow ? 'LOGIN_BLOQUEADO_EXPIRADO' : 'LOGIN_BLOQUEADO_INATIVO',
        target_project_or_unit: 'portal',
        target_entity: 'auth_session',
        target_id: current.uid,
        action_summary: expiredNow
          ? 'Sessão encerrada automaticamente por vencimento da data de expiração.'
          : 'Sessão encerrada por usuário inativo.',
      });
      void signOutAdmin();
      setPortalUser(null);
      setStore({ version: 2, units: [] });
      hydratedUnitIdsRef.current = new Set();
      contractsLoadedUnitIdsRef.current = new Set();
      hydratingPromisesRef.current.clear();
      setHydratedUnitIds([]);
      setSelectedUnitId(null);
      setActiveView('portal');
      setBlockedMessage(
        expiredNow
          ? 'O prazo de validade do seu acesso expirou durante a sessão. Solicite renovação ao Master Admin.'
          : 'Seu cadastro foi inativado.'
      );
      return false;
    }
    return true;
  }, []);

  useEffect(() => {
    if (!portalUser || !portalUser.access_expires_at) return;
    const timer = window.setInterval(() => {
      enforceActiveSessionOrLogout();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [portalUser, enforceActiveSessionOrLogout]);

  const handleLogout = useCallback(async () => {
    if (portalUser) {
      await recordAuditEvent({
        actor: portalUser,
        event_type: 'LOGOUT',
        target_project_or_unit: selectedUnitId || 'portal',
        target_entity: 'auth_session',
        target_id: portalUser.uid,
        action_summary: 'Logout realizado voluntariamente pelo usuário.',
      });
    }
    await signOutAdmin();
    setPortalUser(null);
    setBlockedMessage(null);
    setPendingEmailVerifyUser(null);
    setStore({ version: 2, units: [] });
    setSelectedUnitId(null);
    setActiveView('portal');
    lastLoggedPageRef.current = '';
    updateUrlUnitParam(null);
  }, [portalUser, selectedUnitId]);

  const hasAcceptedCurrentLgpd = Boolean(
    portalUser?.lgpd_accepted_at && portalUser?.lgpd_version === LGPD_CURRENT_VERSION
  );

  // Auditoria automática de visualização de página / módulo
  useEffect(() => {
    if (
      !portalUser ||
      !isPortalUserActiveAndValid(portalUser) ||
      portalUser.must_change_password ||
      !hasAcceptedCurrentLgpd
    ) {
      return;
    }

    const viewKey = showLgpdRoute
      ? '/lgpd'
      : activeView === 'institutions'
      ? '/instituicoes'
      : activeView === 'partners'
      ? '/clientes-parceiros'
      : activeView === 'licitacoes'
      ? '/licitacoes'
      : activeView === 'radar'
      ? '/radar-prazos'
      : activeView === 'master_access'
      ? `/master-access/${masterInitialSubTab}`
      : activeView === 'admin'
      ? `/operacao/${adminUnitId}`
      : selectedUnitId
      ? `/unidade/${selectedUnitId}/${activeTopic}`
      : '/unidades';

    if (lastLoggedPageRef.current === viewKey) return;
    lastLoggedPageRef.current = viewKey;

    const unitObj = store.units.find(
      (u) => u.id === (activeView === 'admin' ? adminUnitId : selectedUnitId)
    );
    const targetUnitLabel =
      activeView === 'licitacoes' ? 'portal-licitacoes' : unitObj ? unitObj.unidade.nome : 'portal';

    void recordAuditEvent({
      actor: portalUser,
      event_type: 'PAGE_VIEW',
      target_project_or_unit: targetUnitLabel,
      target_entity: showLgpdRoute
        ? 'lgpd'
        : activeView === 'licitacoes'
        ? 'licitacoes'
        : activeView === 'master_access'
        ? 'cadastro_master'
        : activeView === 'admin'
        ? 'operacao_unidade'
        : selectedUnitId
        ? `painel_${activeTopic}`
        : 'seletor_unidades',
      target_id: selectedUnitId || activeView,
      action_summary: `Acesso à visualização ${viewKey}.`,
      route: viewKey,
    });
  }, [
    portalUser,
    hasAcceptedCurrentLgpd,
    showLgpdRoute,
    activeView,
    masterInitialSubTab,
    adminUnitId,
    selectedUnitId,
    activeTopic,
    store.units,
  ]);

  const activePublicUnit: DashboardUnitDatabase | undefined = useMemo(() => {
    if (store.units.length === 0) return undefined;
    return store.units.find((u) => u.id === selectedUnitId) || store.units[0];
  }, [selectedUnitId, store.units]);

  const activeAdminUnit: DashboardUnitDatabase | undefined = useMemo(() => {
    if (store.units.length === 0) return undefined;
    return store.units.find((u) => u.id === adminUnitId) || store.units[0];
  }, [adminUnitId, store.units]);

  const activePublicPermissions = useMemo(() => {
    return getEffectiveUnitPermissions(portalUser, activePublicUnit?.id || '');
  }, [portalUser, activePublicUnit?.id]);

  const activeAdminPermissions = useMemo(() => {
    return getEffectiveUnitPermissions(portalUser, activeAdminUnit?.id || '');
  }, [portalUser, activeAdminUnit?.id]);

  const canOpenAdminFromHeader = useMemo(() => {
    const refUnitId = selectedUnitId || activeAdminUnit?.id;
    return canUserOpenAdminArea(portalUser, refUnitId);
  }, [portalUser, selectedUnitId, activeAdminUnit?.id]);

  const canOpenMasterAccess = Boolean(
    portalUser &&
      isPortalUserActiveAndValid(portalUser) &&
      (portalUser.role === 'master_admin' || portalUser.can_register_users)
  );

  const canOpenInstitutions = Boolean(
    portalUser && canUserAccessInstitutions(portalUser)
  );

  const canOpenLicitacoes = Boolean(
    portalUser && canUserAccessLicitacoes(portalUser)
  );

  const registeredInstitutions = useMemo(
    () => authorizedInstitutions.filter((inst) => inst.entity_type !== 'parceiro'),
    [authorizedInstitutions]
  );

  const registeredPartners = useMemo(
    () => authorizedInstitutions.filter((inst) => inst.entity_type === 'parceiro'),
    [authorizedInstitutions]
  );

  const canAccessActivityReports = useMemo(
    () => canUserAccessActivityReports(portalUser, activePublicUnit?.id),
    [portalUser, activePublicUnit?.id]
  );

  useEffect(() => {
    if (activeTopic === 'relatorio_atividades' && !canAccessActivityReports) {
      setActiveTopic('resumo_executivo');
    }
  }, [activeTopic, canAccessActivityReports]);

  useEffect(() => {
    if (!portalUser || !canOpenInstitutions || !hasAcceptedCurrentLgpd) {
      setAuthorizedInstitutions([]);
      return;
    }
    let cancelled = false;
    listAuthorizedInstitutions(portalUser)
      .then((list) => {
        if (!cancelled) setAuthorizedInstitutions(list);
      })
      .catch(() => {
        if (!cancelled) setAuthorizedInstitutions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [portalUser, canOpenInstitutions, hasAcceptedCurrentLgpd]);

  const linkedPartnersCountByUnitId = useMemo(() => {
    const setsByUnit: Record<string, Set<string>> = {};
    const addLink = (uId: string, pId: string) => {
      if (!setsByUnit[uId]) setsByUnit[uId] = new Set();
      setsByUnit[uId].add(pId);
    };
    authorizedInstitutions
      .filter((inst) => inst.entity_type === 'parceiro')
      .forEach((partner) => {
        (partner.linked_unit_ids || []).forEach((uId) => addLink(uId, partner.id));
      });
    store.units.forEach((u) => {
      if (u.unidade.partner_id) {
        addLink(u.id, u.unidade.partner_id);
      }
    });
    const counts: Record<string, number> = {};
    Object.entries(setsByUnit).forEach(([uId, set]) => {
      counts[uId] = set.size;
    });
    return counts;
  }, [authorizedInstitutions, store.units]);

  const linkedPartnersForActiveUnit = useMemo(() => {
    if (!activePublicUnit) return [];
    const directPartnerId = activePublicUnit.unidade.partner_id;
    return authorizedInstitutions.filter(
      (inst) =>
        inst.entity_type === 'parceiro' &&
        ((inst.linked_unit_ids || []).includes(activePublicUnit.id) ||
          (Boolean(directPartnerId) && inst.id === directPartnerId))
    );
  }, [authorizedInstitutions, activePublicUnit]);

  const handleEditUnitDirect = useCallback(
    (unitId: string) => {
      if (!enforceActiveSessionOrLogout()) return;
      if (!canUserOpenAdminArea(portalUser, unitId)) {
        showToast('Seu perfil possui acesso somente leitura nesta unidade.');
        return;
      }
      setSelectedUnitId(unitId);
      setAdminUnitId(unitId);
      setPendingAdminEditUnitId(unitId);
      setAdminInitialTab('unidades');
      setActiveView('admin');
      setMobileNavOpen(false);
    },
    [enforceActiveSessionOrLogout, portalUser, showToast]
  );

  const handleOpenInstitutionDirect = useCallback(
    (inst: Institution) => {
      if (!enforceActiveSessionOrLogout()) return;
      setPendingInstitutionId(inst.id);
      setActiveView(inst.entity_type === 'parceiro' ? 'partners' : 'institutions');
      setMobileNavOpen(false);
    },
    [enforceActiveSessionOrLogout]
  );

  const handleClearPendingInstitutionId = useCallback(() => {
    setPendingInstitutionId(null);
  }, []);

  const handleClearPendingAdminEditUnitId = useCallback(() => {
    setPendingAdminEditUnitId(null);
  }, []);

  const handleInstitutionsListLoaded = useCallback((list: Institution[]) => {
    setAuthorizedInstitutions((prev) => [
      ...prev.filter((i) => i.entity_type === 'parceiro'),
      ...list,
    ]);
  }, []);

  const handlePartnersListLoaded = useCallback((list: Institution[]) => {
    setAuthorizedInstitutions((prev) => [
      ...prev.filter((i) => i.entity_type !== 'parceiro'),
      ...list,
    ]);
  }, []);

  const handleOpenUnitFromModule = useCallback((unitId: string) => {
    setSelectedUnitId(unitId);
    setAdminUnitId(unitId);
    updateUrlUnitParam(unitId);
    setActiveView('portal');
  }, []);

  const handleRegisterPdfBuilder = useCallback((builder: () => PdfReportPayload) => {
    pdfBuilderRef.current = builder;
  }, []);

  const handleAuditAction = useCallback(
    (
      eventType: AuditEventType,
      targetEntity: string,
      targetId: string,
      actionSummary: string,
      metadata?: Record<string, string | number | boolean | null>
    ) => {
      if (!portalUser) return;
      const targetUnit =
        storeRef.current.units.find(
          (u) => u.id === (activeView === 'admin' ? adminUnitId : selectedUnitId)
        )?.unidade.nome || 'portal';

      void recordAuditEvent({
        actor: portalUser,
        event_type: eventType,
        target_project_or_unit: targetUnit,
        target_entity: targetEntity,
        target_id: targetId,
        action_summary: actionSummary,
        metadata,
      });
    },
    [portalUser, activeView, adminUnitId, selectedUnitId]
  );

  const handleSelectPublicUnit = (unitId: string) => {
    if (!enforceActiveSessionOrLogout()) return;
    const perms = getEffectiveUnitPermissions(portalUser, unitId);
    if (!perms.can_view) {
      showToast('Seu usuário não tem permissão de visualização nesta unidade.');
      return;
    }
    setSelectedUnitId(unitId);
    setAdminUnitId(unitId);
    updateUrlUnitParam(unitId);
    setActiveTopic('resumo_executivo');
    setFilters(DEFAULT_FILTERS);
    setActiveView('portal');
    setMobileNavOpen(false);
  };

  const handleBackToUnitSelector = () => {
    setSelectedUnitId(null);
    updateUrlUnitParam(null);
    setActiveView('portal');
    setMobileNavOpen(false);
  };

  const handleUpdateAdminUnitDb = useCallback(
    (nextRaw: DashboardDatabase, msg?: string) => {
      if (!enforceActiveSessionOrLogout() || !portalUser || !activeAdminUnit) return;
      const targetId = activeAdminUnit.id;
      if (cloudInitialized && !hydratedUnitIdsRef.current.has(targetId)) {
        showToast('Aguarde o carregamento completo da unidade antes de salvar alterações.');
        void ensureUnitHydrated(targetId);
        return;
      }
      const prevUnit = storeRef.current.units.find((u) => u.id === targetId);
      const nextUnit = normalizeUnitDatabase({ ...nextRaw, id: targetId }, targetId);
      const nextUnits = storeRef.current.units.map((u) =>
        u.id === targetId ? nextUnit : u
      );
      const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };

      setStore(nextStore);
      if (!cloudInitialized && portalUser.role === 'master_admin') {
        saveMultiUnitStore(nextStore);
      }

      if (authUser) {
        const previousStore = storeRef.current;
        setIsSyncingCloud(true);
        const syncPromise =
          !cloudInitialized && portalUser.role === 'master_admin'
            ? publishAllUnitsToCloud(nextUnits, authUser.uid)
            : syncUnitDiffToCloud(prevUnit, nextUnit, authUser.uid, cloudInitialized, portalUser);

        void syncPromise
          .then(() => {
            setCloudInitialized(true);
            if (msg) showToast(`${msg} (Salvo na nuvem)`);
          })
          .catch((err) => {
            console.error('Erro ao gravar atualização da unidade no Firestore:', err);
            setStore(previousStore);
            if (portalUser.role === 'master_admin') {
              saveMultiUnitStore(previousStore);
            }
            showToast(
              describeFirestoreSyncError(
                err,
                'Não foi possível gravar a alteração no Firestore. A tela foi restaurada para evitar perda de sincronismo.'
              )
            );
          })
          .finally(() => {
            setIsSyncingCloud(false);
          });
      }
    },
    [
      activeAdminUnit,
      authUser,
      cloudInitialized,
      enforceActiveSessionOrLogout,
      ensureUnitHydrated,
      portalUser,
      showToast,
    ]
  );

  const handleCreateOrSaveOtherUnit = useCallback(
    async (unitObj: DashboardUnitDatabase): Promise<{ ok: boolean; error?: string }> => {
      if (!enforceActiveSessionOrLogout() || !portalUser || !authUser) {
        return { ok: false, error: 'Sessão expirada ou não autenticada. Faça login novamente.' };
      }
      const exists = storeRef.current.units.some((u) => u.id === unitObj.id);
      if (!exists && portalUser.role !== 'master_admin') {
        const msg = 'Apenas o Master Admin pode criar novas unidades.';
        showToast(msg);
        return { ok: false, error: msg };
      }

      const prevUnit = storeRef.current.units.find((u) => u.id === unitObj.id);
      const isExistingUnhydrated = exists && !hydratedUnitIdsRef.current.has(unitObj.id);
      const nextUnits = exists
        ? storeRef.current.units.map((u) => (u.id === unitObj.id ? unitObj : u))
        : [...storeRef.current.units, unitObj];

      setIsSyncingCloud(true);
      try {
        await syncUnitDiffToCloud(
          prevUnit,
          unitObj,
          authUser.uid,
          true,
          portalUser,
          isExistingUnhydrated ? { skipSubcollectionDiff: true } : undefined
        );

        const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };
        setStore(nextStore);
        if (!exists) {
          hydratedUnitIdsRef.current.add(unitObj.id);
          contractsLoadedUnitIdsRef.current.add(unitObj.id);
          setHydratedUnitIds(Array.from(hydratedUnitIdsRef.current));
        }
        if (!cloudInitialized && portalUser.role === 'master_admin') {
          saveMultiUnitStore(nextStore);
        }
        setCloudInitialized(true);
        cloudInitializedRef.current = true;
        setAdminUnitId(unitObj.id);
        showToast(
          exists
            ? 'Unidade atualizada e confirmada na nuvem.'
            : 'Nova unidade salva e confirmada na nuvem.'
        );
        return { ok: true };
      } catch (err) {
        console.error('Erro ao salvar unidade no Firestore:', err);
        const msg = describeFirestoreSyncError(
          err,
          'Não foi possível gravar a unidade no banco de dados (Firestore). Tente novamente.'
        );
        showToast(msg);
        return { ok: false, error: msg };
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [authUser, cloudInitialized, enforceActiveSessionOrLogout, portalUser, showToast]
  );

  const handleLinkUnitInstitution = useCallback(
    async (unitId: string, institution: Institution | null) => {
      if (!enforceActiveSessionOrLogout() || !portalUser || !authUser) return;
      const prevUnit = storeRef.current.units.find((u) => u.id === unitId);
      if (!prevUnit) return;
      if (portalUser.role !== 'master_admin') {
        const uPerms = getEffectiveUnitPermissions(portalUser, unitId);
        if (!uPerms.can_create_edit_goals) {
          showToast('Você não possui permissão para vincular esta unidade.');
          return;
        }
      }

      const nextUnidade = { ...prevUnit.unidade };
      if (institution) {
        nextUnidade.institution_id = institution.id;
        nextUnidade.gestora = institution.nome_fantasia;
      } else {
        delete nextUnidade.institution_id;
      }

      const nextUnit: DashboardUnitDatabase = {
        ...prevUnit,
        unidade: nextUnidade,
      };
      const nextUnits = storeRef.current.units.map((u) =>
        u.id === unitId ? nextUnit : u
      );
      const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };
      setStore(nextStore);
      if (!cloudInitialized && portalUser.role === 'master_admin') {
        saveMultiUnitStore(nextStore);
      }

      setIsSyncingCloud(true);
      try {
        await syncUnitDiffToCloud(prevUnit, nextUnit, authUser.uid, cloudInitialized, portalUser, {
          skipSubcollectionDiff: true,
        });
        setCloudInitialized(true);
        void recordAuditEvent({
          actor: portalUser,
          institution_id: institution?.id,
          event_type: 'RECORD_UPDATED',
          target_project_or_unit: prevUnit.unidade.nome,
          target_entity: 'unidade',
          target_id: unitId,
          action_summary: institution
            ? `Unidade "${prevUnit.unidade.nome}" vinculada à instituição "${institution.nome_fantasia}".`
            : `Vínculo institucional removido da unidade "${prevUnit.unidade.nome}".`,
        });
        showToast(
          institution
            ? `Unidade "${prevUnit.unidade.nome}" vinculada a ${institution.nome_fantasia}.`
            : `Vínculo institucional removido de "${prevUnit.unidade.nome}".`
        );
      } catch (err) {
        console.error('Erro ao vincular unidade à instituição:', err);
        setStore((curr) => ({
          ...curr,
          units: curr.units.map((u) => (u.id === unitId ? prevUnit : u)),
        }));
        showToast('Não foi possível salvar o vínculo da unidade na nuvem.');
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [authUser, cloudInitialized, enforceActiveSessionOrLogout, portalUser, showToast]
  );

  const handleDeleteUnit = useCallback(
    async (unitId: string) => {
      if (!enforceActiveSessionOrLogout() || !portalUser || portalUser.role !== 'master_admin') {
        return;
      }
      if (storeRef.current.units.length <= 1) return;

      if (cloudInitialized) {
        setIsSyncingCloud(true);
        try {
          await deleteUnitFromCloud(unitId);
        } catch (err) {
          console.error('Erro ao excluir unidade no Firestore:', err);
          showToast(
            describeFirestoreSyncError(err, 'Falha ao excluir a unidade no Firestore.')
          );
          setIsSyncingCloud(false);
          return;
        } finally {
          setIsSyncingCloud(false);
        }
      }

      const nextUnits = storeRef.current.units.filter((u) => u.id !== unitId);
      const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };
      setStore(nextStore);
      saveMultiUnitStore(nextStore);

      if (adminUnitId === unitId) {
        setAdminUnitId(nextUnits[0].id);
      }
      if (selectedUnitId === unitId) {
        setSelectedUnitId(null);
        updateUrlUnitParam(null);
      }

      showToast(
        cloudInitialized
          ? 'Unidade removida da base e confirmada na nuvem.'
          : 'Unidade removida.'
      );
    },
    [
      adminUnitId,
      cloudInitialized,
      enforceActiveSessionOrLogout,
      portalUser,
      selectedUnitId,
      showToast,
    ]
  );

  const handlePublishAllToCloud = useCallback(async () => {
    if (!enforceActiveSessionOrLogout() || !authUser || portalUser?.role !== 'master_admin') {
      return;
    }
    setIsSyncingCloud(true);
    try {
      await publishAllUnitsToCloud(storeRef.current.units, authUser.uid);
      setCloudInitialized(true);
      showToast('Todas as unidades e dados foram publicados na nuvem.');
    } catch (err) {
      console.error('Erro ao publicar base na nuvem:', err);
      showToast(
        describeFirestoreSyncError(
          err,
          'Erro ao publicar a base na nuvem. Verifique as permissões.'
        )
      );
    } finally {
      setIsSyncingCloud(false);
    }
  }, [authUser, enforceActiveSessionOrLogout, portalUser, showToast]);

  const availableYears = useMemo(() => {
    const yrs = new Set<number>();
    if (!activePublicUnit) return [new Date().getFullYear()];
    const collect = (arr: { data_referencia: string }[]) =>
      arr.forEach((r) => yrs.add(deriveTemporalFields(r.data_referencia).ano));
    collect(activePublicUnit.indicadores_meta);
    collect(activePublicUnit.producao_especialidades);
    collect(activePublicUnit.producao_medica);
    collect(activePublicUnit.ouvidoria);
    collect(activePublicUnit.alertas_encaminhamentos);
    if (yrs.size === 0) yrs.add(new Date().getFullYear());
    return Array.from(yrs).sort((a, b) => b - a);
  }, [activePublicUnit]);

  const availableDays = useMemo(() => {
    const days = new Set<number>();
    if (!activePublicUnit) return [];
    const collect = (arr: { data_referencia: string }[]) =>
      arr.forEach((r) => {
        const t = deriveTemporalFields(r.data_referencia);
        if (
          (filters.ano === 'todos' || t.ano === filters.ano) &&
          (filters.mes === 'todos' || t.mes === filters.mes)
        ) {
          days.add(t.dia);
        }
      });
    collect(activePublicUnit.indicadores_meta);
    collect(activePublicUnit.producao_especialidades);
    collect(activePublicUnit.producao_medica);
    collect(activePublicUnit.ouvidoria);
    collect(activePublicUnit.alertas_encaminhamentos);
    return Array.from(days).sort((a, b) => a - b);
  }, [activePublicUnit, filters.ano, filters.mes]);

  const handleOpenAdmin = (targetTab: AdminSectionId = 'indicadores_meta') => {
    if (!enforceActiveSessionOrLogout()) return;
    if (activeView === 'admin') {
      setActiveView('portal');
      return;
    }
    const targetId = selectedUnitId || activeAdminUnit?.id;
    if (!canUserOpenAdminArea(portalUser, targetId)) {
      showToast('Seu perfil possui acesso somente leitura nesta unidade.');
      return;
    }
    if (selectedUnitId) {
      setAdminUnitId(selectedUnitId);
    }
    setAdminInitialTab(targetTab);
    setActiveView('admin');
    setMobileNavOpen(false);
  };

  const handleExportPdf = async () => {
    if (!enforceActiveSessionOrLogout()) return;
    if (!activePublicPermissions.can_download) {
      showToast('Seu perfil não possui permissão de download nesta unidade.');
      return;
    }
    if (!pdfBuilderRef.current || !activePublicUnit) return;
    setIsExportingPdf(true);
    try {
      const payload = pdfBuilderRef.current();
      await generateDashboardPdfReport(payload);
      handleAuditAction(
        'FILE_DOWNLOAD',
        'relatorio_executivo_pdf',
        activePublicUnit.id,
        `Exportação de Relatório Executivo PDF (${activeTopic}) da unidade ${activePublicUnit.unidade.nome}.`
      );
      showToast('Relatório PDF gerado com sucesso.');
    } catch {
      showToast('Não foi possível gerar o PDF. Tente novamente.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  // --- GATES DE SEGURANÇA, PRIMEIRO ACESSO E LGPD ---
  if (authChecking) {
    return (
      <div className="bg-hemera-login flex min-h-screen items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3 rounded-xl border border-[#48a6f7]/25 bg-white px-8 py-7 text-center shadow-2xl shadow-slate-950/40">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-[#00609e]" />
          <p className="text-xs font-semibold text-slate-800">
            Validando credenciais e permissões no portal Hemera Gestão...
          </p>
        </div>
      </div>
    );
  }

  if (showLgpdRoute) {
    const isAuthenticated = Boolean(authUser && portalUser && isPortalUserActiveAndValid(portalUser));
    const mustAccept = Boolean(isAuthenticated && !hasAcceptedCurrentLgpd);
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
            Carregando termos e privacidade...
          </div>
        }
      >
        <LgpdPage
          isAuthenticated={isAuthenticated}
          mustAccept={mustAccept}
          acceptedAt={portalUser?.lgpd_accepted_at}
          acceptedVersion={portalUser?.lgpd_version}
          userName={portalUser?.nome}
          onAcceptTerms={
            portalUser
              ? async () => {
                  const updated = await acceptLgpdTerms(portalUser);
                  setPortalUser(updated);
                  exitLgpdRoute();
                  await refreshUnitsForUser(updated, false);
                }
              : undefined
          }
          onBack={exitLgpdRoute}
        />
      </Suspense>
    );
  }

  if (
    !authUser ||
    !portalUser ||
    !isPortalUserActiveAndValid(portalUser) ||
    blockedMessage ||
    pendingEmailVerifyUser ||
    portalUser.must_change_password
  ) {
    return (
      <LoginScreen
        blockedMessage={blockedMessage}
        pendingEmailVerifyUser={pendingEmailVerifyUser}
        mustChangePasswordUser={
          portalUser?.must_change_password && authUser
            ? {
                firebaseUser: authUser,
                nome: portalUser.nome,
                email: portalUser.email,
              }
            : null
        }
        onPasswordChanged={async () => {
          if (!portalUser) return;
          const updated = await clearMustChangePasswordFlag(portalUser);
          setPortalUser(updated);
          await refreshUnitsForUser(updated, false);
        }}
        onRefreshVerification={async () => {
          if (!auth.currentUser) return;
          await auth.currentUser.reload();
          await authenticateUserSession(auth.currentUser, true);
        }}
        onOpenLgpd={navigateToLgpd}
      />
    );
  }

  if (!hasAcceptedCurrentLgpd) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
            Carregando termos e privacidade...
          </div>
        }
      >
        <LgpdPage
          isAuthenticated={true}
          mustAccept={true}
          userName={portalUser.nome}
          onAcceptTerms={async () => {
            const updated = await acceptLgpdTerms(portalUser);
            setPortalUser(updated);
            await refreshUnitsForUser(updated, false);
          }}
          onBack={() => void handleLogout()}
        />
      </Suspense>
    );
  }

  const effectiveActiveTopic: PublicTopicId =
    activeTopic === 'relatorio_atividades' && !canAccessActivityReports
      ? 'resumo_executivo'
      : activeTopic;

  const activeTopicMeta =
    PUBLIC_TOPICS.find((t) => t.id === effectiveActiveTopic) ?? PUBLIC_TOPICS[0];

  const showUnitDashboardSidebar =
    activeView === 'portal' && selectedUnitId !== null && Boolean(activePublicUnit);

  const adminPermittedUnits = store.units.filter((u) =>
    canUserOpenAdminArea(portalUser, u.id)
  );

  const renderSidebarNav = () => {
    if (!activePublicUnit) return null;
    return (
      <div className="flex h-full flex-col justify-between">
        <div>
          <div className="border-b border-slate-200 px-5 py-4">
            <p className="font-display text-sm font-bold text-slate-900">
              {activePublicUnit.unidade.nome}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {activePublicUnit.unidade.gestora} · {activePublicUnit.unidade.municipio}
            </p>
            {((activePublicUnit.unidade.projeto_fase &&
              activePublicUnit.unidade.projeto_fase !== 'em_operacao') ||
              (activePublicUnit.unidade.projeto_tipo &&
                activePublicUnit.unidade.projeto_tipo !== 'gestao_unidade')) && (
              <div className="mt-2 flex flex-wrap gap-1">
                {activePublicUnit.unidade.projeto_fase &&
                  activePublicUnit.unidade.projeto_fase !== 'em_operacao' && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                        activePublicUnit.unidade.projeto_fase === 'prospect'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : activePublicUnit.unidade.projeto_fase === 'implantacao'
                          ? 'border-sky-200 bg-sky-50 text-[#00609e]'
                          : 'border-slate-200 bg-slate-100 text-slate-600'
                      }`}
                    >
                      {getProjetoFaseLabel(activePublicUnit.unidade.projeto_fase, true)}
                    </span>
                  )}
                {activePublicUnit.unidade.projeto_tipo &&
                  activePublicUnit.unidade.projeto_tipo !== 'gestao_unidade' && (
                    <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F4C5C]">
                      {getProjetoTipoLabel(activePublicUnit.unidade.projeto_tipo, true)}
                    </span>
                  )}
              </div>
            )}
            {activePublicUnit.unidade.origem_recurso && (
              <p className="mt-1 text-[11px] font-medium text-[#0F4C5C]">
                {activePublicUnit.unidade.origem_recurso}
              </p>
            )}
            {(() => {
              const vig = evaluateProjetoVigencia(activePublicUnit.unidade);
              if (!vig.configured) return null;
              const dotClass =
                vig.level === 'verde'
                  ? 'bg-emerald-500'
                  : vig.level === 'amarelo'
                  ? 'bg-amber-500'
                  : vig.level === 'vermelho'
                  ? 'bg-red-500'
                  : 'bg-slate-400';
              const boxClass =
                vig.level === 'verde'
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : vig.level === 'amarelo'
                  ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                  : vig.level === 'vermelho'
                  ? 'border-red-200 bg-red-50/80 text-red-900'
                  : 'border-slate-200 bg-slate-50 text-slate-600';
              return (
                <div className={`mt-2.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${boxClass}`}>
                  <div className="flex items-center gap-1.5 font-semibold">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                    <span className="truncate">{vig.label}</span>
                  </div>
                  <p className="mt-0.5 text-[10px] opacity-85 truncate">
                    {vig.modeloLabel} · {vig.hint}
                  </p>
                </div>
              );
            })()}
            <button
              type="button"
              onClick={handleBackToUnitSelector}
              className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-[#00609e] transition-colors hover:bg-slate-100 cursor-pointer"
            >
              <ArrowLeftRight className="h-3 w-3" />
              Trocar Unidade
            </button>
          </div>

          <nav aria-label="Tópicos do Painel" className="space-y-1 p-3">
            {PUBLIC_TOPICS.filter(
              (topic) => topic.id !== 'relatorio_atividades' || canAccessActivityReports
            ).map((topic) => {
              const Icon = TOPIC_ICONS[topic.id];
              const isActive = activeView === 'portal' && effectiveActiveTopic === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => {
                    setActiveTopic(topic.id);
                    setActiveView('portal');
                    setMobileNavOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#00609e] text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{topic.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-slate-200 p-4 text-xs text-slate-500 space-y-2">
          <div>
            <p className="font-medium text-slate-700">Prestação de Contas</p>
            <p className="mt-0.5">
              {cloudInitialized ? 'Sincronizado em nuvem' : 'Base local'} · Destaque:{' '}
              {activePublicUnit.unidade.competencia_destaque}
            </p>
          </div>
          <button
            type="button"
            disabled={isSyncingCloud}
            onClick={() => void refreshUnitsForUser(portalUser, true)}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            {isSyncingCloud ? 'Atualizando...' : 'Atualizar da nuvem'}
          </button>
        </div>
      </div>
    );
  };

  const viewCanvasClass =
    activeView === 'radar'
      ? 'bg-hemera-view-radar'
      : activeView === 'institutions'
      ? 'bg-hemera-view-institutions'
      : activeView === 'partners'
      ? 'bg-hemera-view-partners'
      : activeView === 'licitacoes'
      ? 'bg-hemera-view-licitacoes'
      : activeView === 'admin'
      ? 'bg-hemera-view-admin'
      : activeView === 'master_access'
      ? 'bg-hemera-view-master'
      : 'bg-hemera-portal';

  const headerAccentBorder =
    activeView === 'radar'
      ? 'border-b-2 border-[#0277bd]'
      : activeView === 'institutions'
      ? 'border-b-2 border-[#1d4ed8]'
      : activeView === 'partners'
      ? 'border-b-2 border-[#0e7490]'
      : activeView === 'licitacoes'
      ? 'border-b-2 border-[#0F4C5C]'
      : activeView === 'admin'
      ? 'border-b-2 border-[#1e3a8a]'
      : activeView === 'master_access'
      ? 'border-b-2 border-[#0a2540]'
      : 'border-b-2 border-[#00609e]';

  const activeBreadcrumbAccent =
    activeView === 'radar'
      ? 'text-[#0277bd]'
      : activeView === 'institutions'
      ? 'text-[#1d4ed8]'
      : activeView === 'partners'
      ? 'text-[#0e7490]'
      : activeView === 'licitacoes'
      ? 'text-[#0F4C5C]'
      : activeView === 'admin'
      ? 'text-[#1e3a8a]'
      : activeView === 'master_access'
      ? 'text-[#0a2540]'
      : 'text-[#00609e]';

  return (
    <div className={`${viewCanvasClass} flex min-h-screen text-slate-900 transition-colors duration-200`}>
      {/* Desktop Sidebar */}
      {showUnitDashboardSidebar && (
        <aside className="hidden w-[264px] shrink-0 border-r border-[#00609e]/20 bg-white lg:block">
          <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebarNav()}</div>
        </aside>
      )}

      {/* Mobile Drawer */}
      {showUnitDashboardSidebar && mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white shadow-xl">
            <div className="flex items-center justify-end border-b border-slate-200 px-4 py-2.5">
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (Responsive header with Hêmera blue tonal identity per module — zero overlap) */}
        <header
          className={`sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 ${headerAccentBorder} bg-white/95 backdrop-blur-xs px-4 sm:px-6 lg:px-6`}
        >
          <div className="flex min-w-0 shrink-0 items-center gap-2.5">
            {showUnitDashboardSidebar && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden cursor-pointer"
                aria-label="Abrir navegação"
              >
                <Menu className="h-4 w-4" />
              </button>
            )}
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                onClick={handleBackToUnitSelector}
                className="font-display font-bold text-slate-900 whitespace-nowrap shrink-0 hover:text-[#00609e] cursor-pointer"
              >
                Hêmera Gestão
              </button>
              <span
                aria-hidden="true"
                className={`text-slate-300 ${showUnitDashboardSidebar ? 'hidden 2xl:inline' : 'hidden sm:inline'}`}
              >
                /
              </span>
              <span
                className={`truncate font-semibold ${activeBreadcrumbAccent} ${
                  showUnitDashboardSidebar
                    ? 'hidden max-w-[220px] 2xl:inline'
                    : 'hidden max-w-[240px] sm:inline xl:max-w-[320px]'
                }`}
              >
                {activeView === 'institutions'
                  ? 'Instituições'
                  : activeView === 'partners'
                  ? 'Clientes e Parceiros'
                  : activeView === 'licitacoes'
                  ? 'Licitações e Editais'
                  : activeView === 'radar'
                  ? 'Radar de Vigências e Prazos'
                  : activeView === 'master_access'
                  ? portalUser.role === 'master_admin'
                    ? 'Cadastro Master de Acesso e Auditoria'
                    : 'Pré-Cadastro Delegado de Acessos'
                  : activeView === 'admin' && activeAdminUnit
                  ? `Operação do Projeto · ${activeAdminUnit.unidade.nome}`
                  : selectedUnitId && activePublicUnit
                  ? `${activePublicUnit.unidade.nome} · ${activeTopicMeta.label}`
                  : 'Seleção de Unidades'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleBackToUnitSelector}
              className={`hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:inline-flex ${
                activeView === 'portal'
                  ? 'bg-[#00609e] text-white shadow-xs'
                  : 'border border-[#00609e]/30 bg-[#e6f2fb] text-[#00609e] hover:bg-[#d5eaf8]'
              }`}
              title="Unidades, Projetos e Prospects"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
              Unidades
            </button>

            <button
              type="button"
              onClick={() => {
                if (!enforceActiveSessionOrLogout()) return;
                setActiveView(activeView === 'radar' ? 'portal' : 'radar');
                setMobileNavOpen(false);
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === 'radar'
                  ? 'bg-[#0277bd] text-white shadow-xs'
                  : 'border border-[#0277bd]/30 bg-[#e0f3fe] text-[#0277bd] hover:bg-[#cae9fc]'
              }`}
              title="Visão consolidada de vencimentos e prazos"
            >
              <CalendarClock className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Radar de Prazos</span>
            </button>

            {canOpenInstitutions && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (!enforceActiveSessionOrLogout()) return;
                    setActiveView(activeView === 'institutions' ? 'portal' : 'institutions');
                    setMobileNavOpen(false);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeView === 'institutions'
                      ? 'bg-[#1d4ed8] text-white shadow-xs'
                      : 'border border-[#1d4ed8]/30 bg-[#e0ecff] text-[#1d4ed8] hover:bg-[#cfe0fe]'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">Instituições</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!enforceActiveSessionOrLogout()) return;
                    setActiveView(activeView === 'partners' ? 'portal' : 'partners');
                    setMobileNavOpen(false);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeView === 'partners'
                      ? 'bg-[#0e7490] text-white shadow-xs'
                      : 'border border-[#0e7490]/35 bg-[#d5f3f7] text-[#0e7490] hover:bg-[#bdeaf0]'
                  }`}
                >
                  <Briefcase className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">Clientes e Parceiros</span>
                </button>
              </>
            )}

            {canOpenLicitacoes && (
              <button
                type="button"
                onClick={() => {
                  if (!enforceActiveSessionOrLogout()) return;
                  setActiveView(activeView === 'licitacoes' ? 'portal' : 'licitacoes');
                  setMobileNavOpen(false);
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'licitacoes'
                    ? 'bg-[#0F4C5C] text-white shadow-xs'
                    : 'border border-[#0F4C5C]/30 bg-[#e2f1f3] text-[#0F4C5C] hover:bg-[#cfe7ea]'
                }`}
                title="Módulo independente de Licitações e Editais"
              >
                <Gavel className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Licitações</span>
              </button>
            )}

            {canOpenAdminFromHeader && activeAdminUnit && (
              <button
                type="button"
                onClick={() =>
                  handleOpenAdmin(
                    effectiveActiveTopic === 'contratos' ? 'contratos' : 'indicadores_meta'
                  )
                }
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'admin'
                    ? 'bg-[#1e3a8a] text-white shadow-xs'
                    : 'border border-[#1e3a8a]/30 bg-[#e0e7f6] text-[#1e3a8a] hover:bg-[#cdd8f0]'
                }`}
                title="Operação / Lançamentos"
              >
                {activeView === 'admin' ? (
                  <>
                    <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
                    Operação (Ativa)
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Operação
                      <span className={showUnitDashboardSidebar ? 'hidden 2xl:inline' : 'hidden xl:inline'}>
                        {' '}/ Lançamentos
                      </span>
                    </span>
                  </>
                )}
              </button>
            )}

            {canOpenMasterAccess && (
              <button
                type="button"
                onClick={() => {
                  if (activeView === 'master_access') {
                    setActiveView('portal');
                  } else {
                    setMasterInitialSubTab('usuarios');
                    setActiveView('master_access');
                  }
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'master_access'
                    ? 'bg-[#0a2540] text-white shadow-xs'
                    : 'border border-[#0a2540]/30 bg-[#dce5ef] text-[#0a2540] hover:bg-[#cbd7e6]'
                }`}
              >
                {portalUser.role === 'master_admin' ? (
                  <KeyRound className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Users className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="hidden md:inline">
                  {portalUser.role === 'master_admin' ? 'Cadastro Master' : 'Delegar Acessos'}
                </span>
              </button>
            )}

            <div
              className={`border-l border-slate-200 pl-2.5 text-right ${
                showUnitDashboardSidebar ? 'hidden 2xl:block' : 'hidden xl:block'
              }`}
            >
              <p className="max-w-[130px] truncate text-xs font-semibold text-slate-900">
                {portalUser.nome}
              </p>
              <p className="text-[10px] text-slate-500">{ROLE_LABELS[portalUser.role]}</p>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              title="Sair do portal"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </header>

        {/* Public Filter Bar (only when viewing a selected unit indicator topic) */}
        {showUnitDashboardSidebar &&
          activePublicUnit &&
          effectiveActiveTopic !== 'relatorio_atividades' &&
          effectiveActiveTopic !== 'oficios_protocolos' && (
          <FilterBar
            filters={filters}
            availableYears={availableYears}
            availableDays={availableDays}
            sazonalidades={activePublicUnit.sazonalidades}
            onChange={setFilters}
            onReset={() => setFilters(DEFAULT_FILTERS)}
            onExportPdf={handleExportPdf}
            isExportingPdf={isExportingPdf}
            canDownload={activePublicPermissions.can_download}
          />
        )}

        {/* Viewport Content */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 p-4 sm:p-6 lg:p-8">
          <Suspense
            fallback={
              <div className="flex min-h-[280px] items-center justify-center rounded-xl border border-slate-200 bg-white/80 text-sm font-medium text-slate-600">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#00609e]" />
                Carregando módulo...
              </div>
            }
          >
            {activeView === 'radar' ? (
              <RadarPrazosView
                portalUser={portalUser}
                units={store.units}
                canOpenInstitutions={canOpenInstitutions}
                onOpenUnit={(unitId, topic) => {
                  setSelectedUnitId(unitId);
                  setAdminUnitId(unitId);
                  updateUrlUnitParam(unitId);
                  if (topic) {
                    setActiveTopic(
                      topic === 'relatorio_atividades' &&
                        !canUserAccessActivityReports(portalUser, unitId)
                        ? 'resumo_executivo'
                        : topic
                    );
                  }
                  setActiveView('portal');
                }}
                onEditUnit={handleEditUnitDirect}
                onOpenInstitution={handleOpenInstitutionDirect}
              />
            ) : activeView === 'institutions' && canOpenInstitutions ? (
              <InstitutionsModule
                key="institutions"
                entityType="instituicao"
                portalUser={portalUser}
                units={store.units}
                initialInstitutionId={pendingInstitutionId}
                onClearInitialInstitutionId={handleClearPendingInstitutionId}
                onInstitutionsLoaded={handleInstitutionsListLoaded}
                onLinkUnitInstitution={handleLinkUnitInstitution}
                onOpenUnit={handleOpenUnitFromModule}
                onToast={showToast}
              />
            ) : activeView === 'partners' && canOpenInstitutions ? (
              <InstitutionsModule
                key="partners"
                entityType="parceiro"
                portalUser={portalUser}
                units={store.units}
                initialInstitutionId={pendingInstitutionId}
                onClearInitialInstitutionId={handleClearPendingInstitutionId}
                onInstitutionsLoaded={handlePartnersListLoaded}
                onOpenUnit={handleOpenUnitFromModule}
                onToast={showToast}
              />
            ) : activeView === 'licitacoes' && canOpenLicitacoes ? (
              <AdminLicitacoesTab
                portalUser={portalUser}
                units={store.units}
                activeUnitId={selectedUnitId || undefined}
                institutions={registeredInstitutions}
                partners={registeredPartners}
                canDelete={canOpenLicitacoes}
                onNotify={showToast}
              />
            ) : activeView === 'master_access' && canOpenMasterAccess ? (
              <MasterAccessPanel
                currentUser={portalUser}
                units={store.units}
                initialSubTab={masterInitialSubTab}
                onToast={showToast}
                onRefreshCurrentUser={async () => {
                  if (auth.currentUser) {
                    await authenticateUserSession(auth.currentUser, false);
                  }
                }}
              />
            ) : activeView === 'admin' && activeAdminUnit && canUserOpenAdminArea(portalUser, activeAdminUnit.id) ? (
              cloudInitialized &&
              adminInitialTab !== 'unidades' &&
              (!hydratedUnitIds.includes(activeAdminUnit.id) || hydratingUnitId === activeAdminUnit.id) ? (
                <div className="flex min-h-[300px] items-center justify-center rounded-xl border border-slate-200 bg-white/90 text-sm font-medium text-slate-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#00609e]" />
                  Carregando indicadores e registros da unidade {activeAdminUnit.unidade.nome}...
                </div>
              ) : (
                <AdminPanel
                  key={`${activeAdminUnit.id}-${adminInitialTab}`}
                  db={activeAdminUnit}
                  units={adminPermittedUnits.length > 0 ? adminPermittedUnits : [activeAdminUnit]}
                  initialTab={adminInitialTab}
                  initialEditUnitId={pendingAdminEditUnitId}
                  onClearInitialEditUnitId={handleClearPendingAdminEditUnitId}
                  onSelectAdminUnit={(unitId) => setAdminUnitId(unitId)}
                  onCreateUnit={handleCreateOrSaveOtherUnit}
                  onDeleteUnit={handleDeleteUnit}
                  onUpdateDb={handleUpdateAdminUnitDb}
                  userEmail={portalUser.email}
                  cloudInitialized={cloudInitialized}
                  isSyncingCloud={isSyncingCloud}
                  onPublishCurrentToCloud={handlePublishAllToCloud}
                  onReloadFromCloud={() => refreshUnitsForUser(portalUser, true)}
                  portalUser={portalUser}
                  unitPermissions={activeAdminPermissions}
                  onAuditAction={handleAuditAction}
                  onNotify={showToast}
                  onLockAdmin={() => {
                    setActiveView('portal');
                  }}
                />
              )
            ) : selectedUnitId && activePublicUnit ? (
              cloudInitialized &&
              (!hydratedUnitIds.includes(activePublicUnit.id) || hydratingUnitId === activePublicUnit.id) ? (
                <div className="flex min-h-[300px] items-center justify-center rounded-xl border border-slate-200 bg-white/90 text-sm font-medium text-slate-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#00609e]" />
                  Carregando painel da unidade {activePublicUnit.unidade.nome}...
                </div>
              ) : (
                <PublicDashboard
                  db={activePublicUnit}
                  activeTopic={effectiveActiveTopic}
                  filters={filters}
                  portalUser={portalUser}
                  unitPermissions={activePublicPermissions}
                  linkedPartners={linkedPartnersForActiveUnit}
                  onOpenPartner={canOpenInstitutions ? handleOpenInstitutionDirect : undefined}
                  onToast={showToast}
                  canDownload={activePublicPermissions.can_download}
                  onAuditDownload={(entity, targetId, summary) =>
                    handleAuditAction('FILE_DOWNLOAD', entity, targetId, summary)
                  }
                  onSaveChartPreference={
                    activePublicPermissions.can_create_edit_goals && authUser
                      ? (topic, chartType) => {
                          if (!enforceActiveSessionOrLogout()) return;
                          const prevUnit = activePublicUnit;
                          const nextUnit = normalizeUnitDatabase(
                            {
                              ...prevUnit,
                              chart_preferences: {
                                ...prevUnit.chart_preferences,
                                [topic]: chartType,
                              },
                            },
                            prevUnit.id
                          );
                          const nextUnits = storeRef.current.units.map((u) =>
                            u.id === prevUnit.id ? nextUnit : u
                          );
                          const nextStore: MultiUnitStore = {
                            ...storeRef.current,
                            units: nextUnits,
                          };
                          setStore(nextStore);
                          if (!cloudInitialized && portalUser.role === 'master_admin') {
                            saveMultiUnitStore(nextStore);
                          }
                          void syncUnitDiffToCloud(
                            prevUnit,
                            nextUnit,
                            authUser.uid,
                            cloudInitialized,
                            portalUser,
                            { skipSubcollectionDiff: true }
                          )
                            .then(() => {
                              setCloudInitialized(true);
                              showToast('Visualização padrão do gráfico salva na nuvem.');
                            })
                            .catch(() => {
                              showToast('Não foi possível salvar a preferência gráfica na nuvem.');
                            });
                        }
                      : undefined
                  }
                  onRegisterPdfBuilder={handleRegisterPdfBuilder}
                />
              )
            ) : (
              <UnitSelectorView
                units={store.units}
                cloudInitialized={cloudInitialized}
                isSyncingCloud={isSyncingCloud}
                hydratedUnitIds={hydratedUnitIds}
                canCreateUnit={portalUser.role === 'master_admin'}
                canEditUnit={(unitId) => canUserOpenAdminArea(portalUser, unitId)}
                onEditUnit={handleEditUnitDirect}
                linkedPartnersCountByUnitId={linkedPartnersCountByUnitId}
                onSelectUnit={handleSelectPublicUnit}
                onOpenNewUnitAdmin={() => handleOpenAdmin('unidades')}
                onRefreshCloud={() => void refreshUnitsForUser(portalUser, true)}
                canOpenLicitacoes={canOpenLicitacoes}
                onOpenLicitacoes={() => {
                  if (!enforceActiveSessionOrLogout()) return;
                  setActiveView('licitacoes');
                  setMobileNavOpen(false);
                }}
              />
            )}
          </Suspense>
        </main>

        {/* Governance & LGPD Footer */}
        <footer className="border-t border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2">
            <span>
              Hemera Gestão · Portal de Governança e Prestação de Contas · Sessão auditada ({portalUser.email})
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={navigateToLgpd}
                className="font-semibold text-[#00609e] hover:underline cursor-pointer"
              >
                LGPD, Privacidade e Termo de Uso (v{LGPD_CURRENT_VERSION})
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed right-4 bottom-4 z-50 rounded-lg border border-slate-200 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
