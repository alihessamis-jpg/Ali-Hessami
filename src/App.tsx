import { Suspense, useEffect, type ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { RequireAuth } from './components/RequireAuth'
import { Layout } from './components/Layout'
import { OverflowDebugPanel } from './components/OverflowDebugPanel'
import { OfflineFileViewer } from './components/OfflineFileViewer'
import { LoginPage } from './pages/LoginPage'
import { DashboardPage } from './pages/DashboardPage'
import { TodayPage } from './pages/TodayPage'
import { PatientsListPage } from './pages/PatientsListPage'
import { PatientDetailPage } from './pages/PatientDetailPage'
import { lazyPage, prefetchPages } from './lib/lazyPage'
import { NephronLoader } from './components/NephronLoader'
import { hideSplash } from './lib/splash'

const VersesPage = lazyPage(() => import('./pages/VersesPage'), 'VersesPage')
const DailyCasePage = lazyPage(() => import('./pages/DailyCasePage'), 'DailyCasePage')
const DailyCaseArchivePage = lazyPage(() => import('./pages/DailyCaseArchivePage'), 'DailyCaseArchivePage')
const HistoryWizardPage = lazyPage(() => import('./pages/HistoryWizardPage'), 'HistoryWizardPage')
const QuickAkiEntryPage = lazyPage(() => import('./pages/QuickAkiEntryPage'), 'QuickAkiEntryPage')
const DischargeSummaryPage = lazyPage(() => import('./pages/DischargeSummaryPage'), 'DischargeSummaryPage')
const ConsultsPage = lazyPage(() => import('./pages/ConsultsPage'), 'ConsultsPage')
const ConsultPage = lazyPage(() => import('./pages/ConsultPage'), 'ConsultPage')
const CalendarPage = lazyPage(() => import('./pages/CalendarPage'), 'CalendarPage')
const RoundsPage = lazyPage(() => import('./pages/RoundsPage'), 'RoundsPage')
const HandoffPage = lazyPage(() => import('./pages/HandoffPage'), 'HandoffPage')
const WeeklyReportPage = lazyPage(() => import('./pages/WeeklyReportPage'), 'WeeklyReportPage')
const CaseLogPage = lazyPage(() => import('./pages/CaseLogPage'), 'CaseLogPage')
const AcademicActivityPage = lazyPage(() => import('./pages/AcademicActivityPage'), 'AcademicActivityPage')
const PedsKbPage = lazyPage(() => import('./pages/PedsKbPage'), 'PedsKbPage')
const ChecklistsPage = lazyPage(() => import('./pages/ChecklistsPage'), 'ChecklistsPage')
const AcademyTopicPage = lazyPage(() => import('./pages/AcademyTopicPage'), 'AcademyTopicPage')
const LibraryPage = lazyPage(() => import('./pages/LibraryPage'), 'LibraryPage')
const ReaderPage = lazyPage(() => import('./pages/ReaderPage'), 'ReaderPage')
const FlashcardsPage = lazyPage(() => import('./pages/FlashcardsPage'), 'FlashcardsPage')
const ReviewPage = lazyPage(() => import('./pages/ReviewPage'), 'ReviewPage')
const PracticePage = lazyPage(() => import('./pages/PracticePage'), 'PracticePage')
const MistakesPage = lazyPage(() => import('./pages/MistakesPage'), 'MistakesPage')
const ChapterStatsPage = lazyPage(() => import('./pages/ChapterStatsPage'), 'ChapterStatsPage')
const ExamPlanPage = lazyPage(() => import('./pages/ExamPlanPage'), 'ExamPlanPage')
const StudyHubPage = lazyPage(() => import('./pages/StudyHubPage'), 'StudyHubPage')
const NewPersonalCasePage = lazyPage(() => import('./pages/NewPersonalCasePage'), 'NewPersonalCasePage')
const ResearchProjectsPage = lazyPage(() => import('./pages/ResearchProjectsPage'), 'ResearchProjectsPage')
const ResearchProjectPage = lazyPage(() => import('./pages/ResearchProjectPage'), 'ResearchProjectPage')
const ThesisFormPage = lazyPage(() => import('./pages/ThesisFormPage'), 'ThesisFormPage')
const ExportPage = lazyPage(() => import('./pages/ExportPage'), 'ExportPage')
const CvPage = lazyPage(() => import('./pages/CvPage'), 'CvPage')
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'), 'SettingsPage')
const PhysiologyLabPage = lazyPage(() => import('./pages/PhysiologyLabPage'), 'PhysiologyLabPage')
const AssistantPage = lazyPage(() => import('./pages/AssistantPage'), 'AssistantPage')

// Sections folded into another page: keep old links (search, assistant,
// bookmarks) working by forwarding to the new tab with the same query.
function MovedTo({ path, tab }: { path: string; tab: string }) {
  const { search, hash } = useLocation()
  const params = new URLSearchParams(search)
  params.set('tab', tab)
  return <Navigate to={`${path}?${params.toString()}${hash}`} replace />
}

function protect(element: ReactElement) {
  return <RequireAuth>{element}</RequireAuth>
}

// Hides the index.html boot splash once the session check is done.
function SplashGate() {
  const { loading } = useAuth()
  useEffect(() => {
    if (!loading) hideSplash()
  }, [loading])
  return null
}

function PageLoading() {
  return <NephronLoader />
}

export function App() {
  useEffect(() => prefetchPages(), [])
  return (
    <AuthProvider>
      <SplashGate />
      <OverflowDebugPanel />
      <OfflineFileViewer />
      <Layout>
        <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={protect(<DashboardPage />)} />
          <Route path="/today" element={protect(<TodayPage />)} />
          <Route path="/verses" element={protect(<VersesPage />)} />
          <Route path="/daily-case" element={protect(<DailyCaseArchivePage />)} />
          <Route path="/daily-case/:id" element={protect(<DailyCasePage />)} />
          <Route path="/patients" element={protect(<PatientsListPage />)} />
          <Route path="/patients/quick-aki" element={protect(<QuickAkiEntryPage />)} />
          <Route path="/patients/handoff" element={protect(<HandoffPage />)} />
          <Route path="/rounds" element={protect(<RoundsPage />)} />
          <Route path="/calendar" element={protect(<CalendarPage />)} />
          <Route path="/patients/:id/discharge" element={protect(<DischargeSummaryPage />)} />
          <Route path="/patients/:id/history" element={protect(<HistoryWizardPage />)} />
          <Route path="/patients/:id" element={protect(<PatientDetailPage />)} />
          <Route path="/consults" element={protect(<ConsultsPage />)} />
          <Route path="/consults/:id" element={protect(<ConsultPage />)} />
          <Route path="/case-log" element={protect(<CaseLogPage />)} />
          <Route path="/academic-activity" element={protect(<AcademicActivityPage />)} />
          <Route path="/reference" element={<MovedTo path="/peds-kb" tab="ref" />} />
          <Route path="/calculators" element={<MovedTo path="/peds-kb" tab="neph" />} />
          <Route path="/peds-kb" element={protect(<PedsKbPage />)} />
          <Route path="/checklists" element={protect(<ChecklistsPage />)} />
          <Route path="/academy" element={protect(<LibraryPage />)} />
          {/* the old topic list is now the Topic Hub tab of the Library */}
          <Route path="/academy/topics" element={<Navigate to="/academy?tab=topics" replace />} />
          <Route path="/academy/reader/:id" element={protect(<ReaderPage />)} />
          <Route path="/academy/flashcards/:chapterId" element={protect(<FlashcardsPage />)} />
          <Route path="/academy/review" element={protect(<ReviewPage />)} />
          <Route path="/academy/practice" element={protect(<PracticePage />)} />
          <Route path="/academy/mistakes" element={protect(<MistakesPage />)} />
          <Route path="/academy/weekly" element={protect(<WeeklyReportPage />)} />
          <Route path="/academy/stats" element={protect(<ChapterStatsPage />)} />
          <Route path="/academy/exam-plan" element={protect(<ExamPlanPage />)} />
          <Route path="/academy/physiology" element={protect(<PhysiologyLabPage />)} />
          <Route path="/academy/:id" element={protect(<AcademyTopicPage />)} />
          <Route path="/high-yield" element={<MovedTo path="/academy" tab="highYield" />} />
          <Route path="/study" element={protect(<StudyHubPage />)} />
          <Route path="/board-readiness" element={<MovedTo path="/academy" tab="readiness" />} />
          <Route path="/study/personal-cases/new" element={protect(<NewPersonalCasePage />)} />
          <Route path="/research" element={protect(<ResearchProjectsPage />)} />
          <Route path="/research/:id" element={protect(<ResearchProjectPage />)} />
          <Route path="/thesis-form" element={protect(<ThesisFormPage />)} />
          <Route path="/export" element={protect(<ExportPage />)} />
          <Route path="/cv" element={protect(<CvPage />)} />
          <Route path="/settings" element={protect(<SettingsPage />)} />
          <Route path="/assistant" element={protect(<AssistantPage />)} />
        </Routes>
        </Suspense>
      </Layout>
    </AuthProvider>
  )
}
