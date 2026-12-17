import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  Activity,
  AlertOctagon,
  ArrowLeftRight,
  CalendarClock,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Lock,
  Menu,
  MessageSquareHeart,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AdminPasswordModal } from './components/AdminPasswordModal';
import { FilterBar } from './components/FilterBar';
import { PUBLIC_TOPICS, PublicDashboard } from './components/PublicDashboard';
import { UnitSelectorView } from './components/UnitSelectorView';
import { auth, checkIsAdminUser, signOutAdmin } from './firebase';
import {
  deleteUnitFromCloud,
  loadAllUnitsFromCloud,
  publishAllUnitsToCloud,
  syncUnitDiffToCloud,
} from './services/firestoreSync';
import {
  DEFAULT_UNIT_ID,
  loadMultiUnitStore,
  normalizeUnitDatabase,
  saveMultiUnitStore,
} from './services/storage';
import {
  AdminSectionId,
  DashboardDatabase,
  DashboardUnitDatabase,
  FilterState,
  MultiUnitStore,
  PublicTopicId,
} from './types/dashboard';
import { deriveTemporalFields } from './utils/temporal';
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
};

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
    // Ignore history errors in restricted sandboxes
  }
}

export default function App() {
  const [store, setStore] = useState<MultiUnitStore>(() => loadMultiUnitStore());
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(() => {
    const fromUrl = readUnitFromUrl();
    if (!fromUrl) return null;
    const initial = loadMultiUnitStore();
    return initial.units.some((u) => u.id === fromUrl) ? fromUrl : null;
  });
  const [adminUnitId, setAdminUnitId] = useState<string>(
    () => readUnitFromUrl() || loadMultiUnitStore().units[0]?.id || DEFAULT_UNIT_ID
  );
  const [adminInitialTab, setAdminInitialTab] =
    useState<AdminSectionId>('indicadores_meta');

  const [cloudInitialized, setCloudInitialized] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(false);

  const [activeTopic, setActiveTopic] = useState<PublicTopicId>('resumo_executivo');
  const [filters, setFilters] = useState<FilterState>({
    ...DEFAULT_FILTERS,
    ano: 2026,
  });
  const [mode, setMode] = useState<'public' | 'admin'>('public');
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [pendingAdminTab, setPendingAdminTab] =
    useState<AdminSectionId>('indicadores_meta');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const pdfBuilderRef = useRef<(() => PdfReportPayload) | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3800);
  }, []);

  const refreshFromCloud = useCallback(
    async (notify = false) => {
      setIsSyncingCloud(true);
      try {
        const res = await loadAllUnitsFromCloud();
        setCloudInitialized(res.initialized);
        if (res.initialized && res.units.length > 0) {
          const nextStore: MultiUnitStore = {
            version: storeRef.current.version,
            units: res.units,
          };
          setStore(nextStore);
          saveMultiUnitStore(nextStore);

          const urlUnit = readUnitFromUrl();
          if (urlUnit && res.units.some((u) => u.id === urlUnit)) {
            setSelectedUnitId(urlUnit);
            setAdminUnitId(urlUnit);
          } else if (
            selectedUnitId &&
            !res.units.some((u) => u.id === selectedUnitId)
          ) {
            setSelectedUnitId(null);
            updateUrlUnitParam(null);
          }

          if (!res.units.some((u) => u.id === adminUnitId)) {
            setAdminUnitId(res.units[0].id);
          }

          if (notify) showToast('Unidades e dados atualizados da nuvem.');
        } else if (notify) {
          showToast('Base em nuvem ainda não inicializada; exibindo dados locais.');
        }
      } catch (err) {
        if (notify) {
          const msg = err instanceof Error ? err.message : '';
          showToast(
            msg.includes('Quota exceeded')
              ? 'Limite diário do Firestore atingido.'
              : 'Não foi possível consultar a nuvem agora.'
          );
        }
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [adminUnitId, selectedUnitId, showToast]
  );

  useEffect(() => {
    void refreshFromCloud(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (!user) {
        setIsAdminUnlocked(false);
        return;
      }
      void checkIsAdminUser(user).then((allowed) => {
        setIsAdminUnlocked(allowed);
        if (!allowed) {
          setMode('public');
        }
      });
    });
    return unsub;
  }, []);

  const activePublicUnit: DashboardUnitDatabase = useMemo(() => {
    return (
      store.units.find((u) => u.id === selectedUnitId) ||
      store.units[0]
    );
  }, [selectedUnitId, store.units]);

  const activeAdminUnit: DashboardUnitDatabase = useMemo(() => {
    return (
      store.units.find((u) => u.id === adminUnitId) ||
      store.units[0]
    );
  }, [adminUnitId, store.units]);

  const handleSelectPublicUnit = (unitId: string) => {
    setSelectedUnitId(unitId);
    setAdminUnitId(unitId);
    updateUrlUnitParam(unitId);
    setActiveTopic('resumo_executivo');
    setFilters(DEFAULT_FILTERS);
    setMode('public');
    setMobileNavOpen(false);
  };

  const handleBackToUnitSelector = () => {
    setSelectedUnitId(null);
    updateUrlUnitParam(null);
    setMode('public');
    setMobileNavOpen(false);
  };

  const handleUpdateAdminUnitDb = useCallback(
    (nextRaw: DashboardDatabase, msg?: string) => {
      const targetId = activeAdminUnit.id;
      const prevUnit = storeRef.current.units.find((u) => u.id === targetId);
      const nextUnit = normalizeUnitDatabase({ ...nextRaw, id: targetId }, targetId);
      const nextUnits = storeRef.current.units.map((u) =>
        u.id === targetId ? nextUnit : u
      );
      const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };

      setStore(nextStore);
      saveMultiUnitStore(nextStore);

      if (authUser && isAdminUnlocked) {
        setIsSyncingCloud(true);
        const syncPromise = !cloudInitialized
          ? publishAllUnitsToCloud(nextUnits, authUser.uid)
          : syncUnitDiffToCloud(prevUnit, nextUnit, authUser.uid, true);

        void syncPromise
          .then(() => {
            setCloudInitialized(true);
            if (msg) showToast(`${msg} (Salvo na nuvem)`);
          })
          .catch((err) => {
            const errMsg = err instanceof Error ? err.message : '';
            showToast(
              errMsg.includes('Quota exceeded')
                ? 'Limite diário do Firestore atingido; alteração mantida localmente.'
                : 'Alteração local salva, mas falhou ao gravar no Firestore.'
            );
          })
          .finally(() => {
            setIsSyncingCloud(false);
          });
      } else if (msg) {
        showToast(msg);
      }
    },
    [activeAdminUnit.id, authUser, cloudInitialized, isAdminUnlocked, showToast]
  );

  const handleCreateOrSaveOtherUnit = useCallback(
    async (unitObj: DashboardUnitDatabase) => {
      const exists = storeRef.current.units.some((u) => u.id === unitObj.id);
      const prevUnit = storeRef.current.units.find((u) => u.id === unitObj.id);
      const nextUnits = exists
        ? storeRef.current.units.map((u) => (u.id === unitObj.id ? unitObj : u))
        : [...storeRef.current.units, unitObj];

      const nextStore: MultiUnitStore = { ...storeRef.current, units: nextUnits };
      setStore(nextStore);
      saveMultiUnitStore(nextStore);
      setAdminUnitId(unitObj.id);

      if (authUser && isAdminUnlocked) {
        setIsSyncingCloud(true);
        try {
          if (!cloudInitialized) {
            await publishAllUnitsToCloud(nextUnits, authUser.uid);
          } else {
            await syncUnitDiffToCloud(prevUnit, unitObj, authUser.uid, true);
          }
          setCloudInitialized(true);
          showToast(
            exists
              ? 'Unidade atualizada na nuvem.'
              : 'Nova unidade criada e publicada na nuvem.'
          );
        } catch {
          showToast('Unidade salva localmente, mas falhou ao gravar no Firestore.');
        } finally {
          setIsSyncingCloud(false);
        }
      } else {
        showToast(exists ? 'Unidade atualizada.' : 'Nova unidade criada.');
      }
    },
    [authUser, cloudInitialized, isAdminUnlocked, showToast]
  );

  const handleDeleteUnit = useCallback(
    async (unitId: string) => {
      if (storeRef.current.units.length <= 1) return;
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

      if (authUser && isAdminUnlocked && cloudInitialized) {
        setIsSyncingCloud(true);
        try {
          await deleteUnitFromCloud(unitId);
          showToast('Unidade removida da base e da nuvem.');
        } catch {
          showToast('Unidade removida localmente, mas falhou ao excluir no Firestore.');
        } finally {
          setIsSyncingCloud(false);
        }
      } else {
        showToast('Unidade removida.');
      }
    },
    [adminUnitId, authUser, cloudInitialized, isAdminUnlocked, selectedUnitId, showToast]
  );

  const handlePublishAllToCloud = useCallback(async () => {
    if (!authUser || !isAdminUnlocked) return;
    setIsSyncingCloud(true);
    try {
      await publishAllUnitsToCloud(storeRef.current.units, authUser.uid);
      setCloudInitialized(true);
      showToast('Todas as unidades e dados foram publicados na nuvem.');
    } catch {
      showToast('Erro ao publicar a base na nuvem. Verifique as permissões.');
    } finally {
      setIsSyncingCloud(false);
    }
  }, [authUser, isAdminUnlocked, showToast]);

  // Derive available years & days dynamically from activePublicUnit
  const availableYears = useMemo(() => {
    const yrs = new Set<number>();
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
    if (mode === 'admin') {
      setMode('public');
      return;
    }
    setAdminInitialTab(targetTab);
    setPendingAdminTab(targetTab);
    if (selectedUnitId) {
      setAdminUnitId(selectedUnitId);
    }
    if (isAdminUnlocked) {
      setMode('admin');
    } else {
      setShowPasswordModal(true);
    }
  };

  const handleExportPdf = async () => {
    if (!pdfBuilderRef.current) return;
    setIsExportingPdf(true);
    try {
      const payload = pdfBuilderRef.current();
      await generateDashboardPdfReport(payload);
      showToast('Relatório PDF gerado com sucesso.');
    } catch {
      showToast('Não foi possível gerar o PDF. Tente novamente.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const activeTopicMeta =
    PUBLIC_TOPICS.find((t) => t.id === activeTopic) ?? PUBLIC_TOPICS[0];

  const renderSidebarNav = () => (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="border-b border-slate-200 px-5 py-4">
          <p className="font-display text-sm font-bold text-slate-900">
            {activePublicUnit.unidade.nome}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {activePublicUnit.unidade.gestora} · {activePublicUnit.unidade.municipio}
          </p>
          <button
            type="button"
            onClick={handleBackToUnitSelector}
            className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-[#0F4C5C] transition-colors hover:bg-slate-100 cursor-pointer"
          >
            <ArrowLeftRight className="h-3 w-3" />
            Trocar Unidade
          </button>
        </div>

        <nav aria-label="Tópicos do Painel" className="space-y-1 p-3">
          {PUBLIC_TOPICS.map((topic) => {
            const Icon = TOPIC_ICONS[topic.id];
            const isActive = mode === 'public' && activeTopic === topic.id;
            return (
              <button
                key={topic.id}
                type="button"
                onClick={() => {
                  setActiveTopic(topic.id);
                  setMode('public');
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#0F4C5C] text-white'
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
          onClick={() => void refreshFromCloud(true)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" />
          {isSyncingCloud ? 'Atualizando...' : 'Atualizar da nuvem'}
        </button>
      </div>
    </div>
  );

  const showUnitDashboardSidebar = mode === 'public' && selectedUnitId !== null;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar (visible only inside a selected unit) */}
      {showUnitDashboardSidebar && (
        <aside className="hidden w-[264px] shrink-0 border-r border-slate-200 bg-white lg:block">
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
        {/* Top Bar (Strict 3-zone contract) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            {showUnitDashboardSidebar && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden cursor-pointer"
                aria-label="Abrir navegação"
              >
                <Menu className="h-4 w-4" />
              </button>
            )}
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                onClick={handleBackToUnitSelector}
                className="font-display font-bold text-slate-900 whitespace-nowrap shrink-0 hover:text-[#0F4C5C] cursor-pointer"
              >
                Hemera Gestão
              </button>
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <span className="truncate font-medium text-slate-600">
                {mode === 'admin'
                  ? `Área Administrativa · ${activeAdminUnit.unidade.nome}`
                  : selectedUnitId
                  ? `${activePublicUnit.unidade.nome} · ${activeTopicMeta.label}`
                  : 'Seleção de Unidades'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {(showUnitDashboardSidebar || mode === 'admin') && (
              <button
                type="button"
                onClick={handleBackToUnitSelector}
                className="hidden h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer sm:inline-flex"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Trocar Unidade
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenAdmin('indicadores_meta')}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'admin'
                  ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {mode === 'admin' ? (
                <>
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  {selectedUnitId ? 'Voltar ao Painel da Unidade' : 'Voltar às Unidades'}
                </>
              ) : isAdminUnlocked ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Área Administrativa
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  Área Administrativa
                </>
              )}
            </button>
          </div>
        </header>

        {/* Public Filter Bar (only when viewing a selected unit) */}
        {showUnitDashboardSidebar && (
          <FilterBar
            filters={filters}
            availableYears={availableYears}
            availableDays={availableDays}
            sazonalidades={activePublicUnit.sazonalidades}
            onChange={setFilters}
            onReset={() => setFilters(DEFAULT_FILTERS)}
            onExportPdf={handleExportPdf}
            isExportingPdf={isExportingPdf}
          />
        )}

        {/* Viewport Content */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 p-4 sm:p-6 lg:p-8">
          {mode === 'admin' ? (
            <AdminPanel
              key={`${activeAdminUnit.id}-${adminInitialTab}`}
              db={activeAdminUnit}
              units={store.units}
              initialTab={adminInitialTab}
              onSelectAdminUnit={(unitId) => setAdminUnitId(unitId)}
              onCreateUnit={handleCreateOrSaveOtherUnit}
              onDeleteUnit={handleDeleteUnit}
              onUpdateDb={handleUpdateAdminUnitDb}
              userEmail={authUser?.email}
              cloudInitialized={cloudInitialized}
              isSyncingCloud={isSyncingCloud}
              onPublishCurrentToCloud={handlePublishAllToCloud}
              onReloadFromCloud={() => refreshFromCloud(true)}
              onLockAdmin={() => {
                void signOutAdmin();
                setIsAdminUnlocked(false);
                setMode('public');
                showToast('Sessão administrativa encerrada.');
              }}
            />
          ) : selectedUnitId ? (
            <PublicDashboard
              db={activePublicUnit}
              activeTopic={activeTopic}
              filters={filters}
              onRegisterPdfBuilder={(builder) => {
                pdfBuilderRef.current = builder;
              }}
            />
          ) : (
            <UnitSelectorView
              units={store.units}
              cloudInitialized={cloudInitialized}
              isSyncingCloud={isSyncingCloud}
              onSelectUnit={handleSelectPublicUnit}
              onOpenNewUnitAdmin={() => handleOpenAdmin('unidades')}
              onRefreshCloud={() => void refreshFromCloud(true)}
            />
          )}
        </main>
      </div>

      {/* Google Sign-In Admin Gate Modal */}
      <AdminPasswordModal
        isOpen={showPasswordModal}
        authUser={authUser}
        isAuthorized={isAdminUnlocked}
        onClose={() => setShowPasswordModal(false)}
        onAuthenticated={(user) => {
          setAuthUser(user);
          setIsAdminUnlocked(true);
          setShowPasswordModal(false);
          setAdminInitialTab(pendingAdminTab);
          setMode('admin');
          showToast('Acesso administrativo liberado.');
        }}
      />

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
