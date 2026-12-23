import { NavLink, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, BarChart3, Globe, Layers, Settings } from 'lucide-react';
import { setAppLanguage } from './i18n/index.js';
import { OverviewRecommenderPage } from './pages/OverviewRecommenderPage.js';
import { EffortScalingPage } from './pages/EffortScalingPage.js';
import { EntityProfilePage } from './pages/EntityProfilePage.js';
import { ExperimentDetailPage } from './pages/ExperimentDetailPage.js';
import { AdminGovernancePage } from './pages/AdminGovernancePage.js';

export function App() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language === 'zh-CN';

  const navCls = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
      isActive
        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
        : 'text-slate-400 hover:text-slate-100 border border-transparent'
    }`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0b1120]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 text-sm font-black text-slate-950">
              E
            </div>
            <div>
              <div className="text-sm font-bold leading-tight text-slate-50">{t('brand')}</div>
              <div className="text-[11px] text-slate-400">{t('brandSub')}</div>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            <NavLink to="/" end className={navCls}>
              <BarChart3 className="h-3.5 w-3.5" />
              {t('nav.overview')}
            </NavLink>
            <NavLink to="/effort-scaling" className={navCls}>
              <Activity className="h-3.5 w-3.5" />
              {t('nav.effort')}
            </NavLink>
            <NavLink to="/profiles" className={navCls}>
              <Layers className="h-3.5 w-3.5" />
              {t('nav.profiles')}
            </NavLink>
            <NavLink to="/admin" className={navCls}>
              <Settings className="h-3.5 w-3.5" />
              {t('nav.admin')}
            </NavLink>
            <button
              type="button"
              onClick={() => setAppLanguage(isZh ? 'en' : 'zh-CN')}
              className="ml-2 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/50"
            >
              <Globe className="h-3.5 w-3.5" />
              {isZh ? 'EN' : '中文'}
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-5 py-6 pb-16">
        <Routes>
          <Route path="/" element={<OverviewRecommenderPage />} />
          <Route path="/effort-scaling" element={<EffortScalingPage />} />
          <Route path="/profiles" element={<EntityProfilePage />} />
          <Route path="/profiles/:type/:id" element={<EntityProfilePage />} />
          <Route path="/experiments/:id" element={<ExperimentDetailPage />} />
          <Route path="/admin" element={<AdminGovernancePage />} />
        </Routes>
      </main>
    </div>
  );
}
