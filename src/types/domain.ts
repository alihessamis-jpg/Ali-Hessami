import type { ClinicalSummary } from '../lib/clinicalSummary'
// Domain shapes match the prototype's TS interfaces (see NEPHRON_HANDOFF.md)
// so existing formulas/logic (e.g. scheduleReview, schwartzEGFR) can be
// reused as-is against these types.

export type PatientCareStatus = 'inpatient' | 'outpatient' | 'discharged' | 'expired'

export interface Patient {
  id: string
  name: string
  code?: string | null
  age?: number | null
  sex?: string | null
  dob?: string | null
  doa?: string | null
  bed?: string | null
  careStatus: PatientCareStatus
  /** Set when careStatus is 'expired'. The chart and case log stay intact. */
  deceasedDate?: string | null
  diagnosis?: string | null
  underlyingDisease?: string | null
  height?: number | null
  weight?: number | null
  heightPct?: number | null
  weightPct?: number | null
  bmiPct?: number | null
  baselineCr?: number | null
  baselineEGFR?: number | null
  dialysisStatus?: string | null
  dialysisModality?: string | null
  dialysisStartDate?: string | null
  transplantStatus?: string | null

  // Assessment: history
  chiefComplaint?: string | null
  hpi?: string | null
  keyPoints?: string | null
  // Markdown case summary / teaching box (overview top card)
  teachingSummary?: string | null
  familyHx?: string | null
  pmh?: string | null
  medHx?: string | null
  allergyHx?: string | null
  dialysisHx?: string | null
  transplantHx?: string | null

  // Assessment: vitals
  vsTemp?: number | null
  vsHR?: number | null
  vsRR?: number | null
  vsBP?: string | null
  vsSpo2?: number | null

  // Assessment: exam
  exGeneral?: string | null
  exHeent?: string | null
  exCVS?: string | null
  exResp?: string | null
  exAbd?: string | null
  exGU?: string | null
  exExtrem?: string | null
  exSkin?: string | null
  exNeuro?: string | null
  exEdema?: string | null
  exHydration?: string | null

  /** Structured pediatric history from the step-by-step wizard (patients.peds_history jsonb). */
  pedsHistory?: import('../lib/pedsHistory').PedsHistory | null
}

/** Patient fields that hold a single scalar value (everything a plain form input edits). */
export type PatientScalarKey = Exclude<keyof Patient, 'pedsHistory'>

export type AdmissionOutcome = 'discharged' | 'expired' | 'transferred' | 'other'

/** One past (or still-open) hospital stay. Dates are Gregorian ISO. */
export interface Admission {
  id: string
  patientId: string
  admittedOn: string
  dischargedOn: string | null
  diagnosis: string | null
  outcome: AdmissionOutcome | null
  notes: string | null
}

export type PatientDraft = Omit<Patient, 'id' | 'careStatus'> & { careStatus?: PatientCareStatus }

export interface MicroSusceptibility {
  antibiotic: string
  result: 'S' | 'I' | 'R'
}

export interface MicroDetails {
  organism: string
  colonyCount?: string | null
  collectionMethod?: string | null
  onAntibiotics?: boolean | null
  susceptibilities: MicroSusceptibility[]
}

export interface LabEntry {
  id: string
  patientId: string
  date: string
  category?: string | null
  test: string
  value?: number | null
  valueText?: string | null
  microDetails?: MicroDetails | null
  unit?: string | null
  ref?: string | null
  comment?: string | null
}

export type LabEntryDraft = Omit<LabEntry, 'id'>

export interface ProgressNote {
  id: string
  patientId: string
  date: string
  weight?: number | null
  bp?: string | null
  uo?: string | null
  S?: string | null
  O?: string | null
  A?: string | null
  P?: string | null
}

export type ProgressNoteDraft = Omit<ProgressNote, 'id'>

export interface Medication {
  id: string
  patientId: string
  name: string
  dose?: string | null
  doseKg?: number | null
  route?: string | null
  freq?: string | null
  start?: string | null
  stop?: string | null
  indication?: string | null
  renalAdj?: string | null
  notes?: string | null
  active: boolean
}

export type MedicationDraft = Omit<Medication, 'id'>

export interface ImagingEntry {
  id: string
  patientId: string
  category?: string | null
  date?: string | null
  notes?: string | null
  report?: string | null
  impression?: string | null
  storagePath?: string | null
}

export type ImagingEntryDraft = Omit<ImagingEntry, 'id'>

export type ReminderType = 'follow_up' | 'surgery' | 'custom'

export interface PatientReminder {
  id: string
  patientId: string
  type: ReminderType
  title: string
  note?: string | null
  eventDate: string
  done: boolean
}

export type PatientReminderDraft = Omit<PatientReminder, 'id'>

export type FollowUpCategory = 'culture' | 'imaging' | 'document' | 'specialized_lab' | 'pathology' | 'other'

export interface FollowUpItem {
  id: string
  patientId: string
  category: FollowUpCategory
  description: string
  orderedDate: string
  resolved: boolean
  resolvedDate?: string | null
  notes?: string | null
  storagePath?: string | null
  filename?: string | null
  createdAt: string
}

export type FollowUpItemDraft = Omit<FollowUpItem, 'id' | 'createdAt'>

export interface DrugRefEntry {
  id: string
  medication: string
  indication?: string | null
  normalDose?: string | null
  pediatricDose?: string | null
  doseKg?: string | null
  maxDose?: string | null
  egfrRange?: string | null
  adjustedDose?: string | null
  frequency?: string | null
  notes?: string | null
  // --- imported-reference fields (Harriet Lane 23e); null on hand-added rows
  sourceKey?: string | null
  source?: string | null
  sourceChapter?: string | null
  sourcePages?: string | null
  tradeNames?: string | null
  drugClass?: string | null
  pregnancyCategory?: string | null
  breastfeedingCategory?: string | null
  renalCaution?: boolean | null
  hepaticCaution?: boolean | null
  pharmacogenomic?: boolean | null
  seeAlso?: string | null
  renalAdjustment?: RenalAdjustment[] | null
  neonatalDose?: string | null
  meningitisDose?: string | null
  /** heavy fields — only present after getDrugReference(id) */
  howSupplied?: string | null
  interactions?: string | null
  renalNotes?: string | null
  monograph?: string | null
}

/** One Harriet Lane Chapter 31 table entry (Table 31.1 antimicrobials / 31.2 non-antimicrobials). */
export interface RenalAdjustment {
  name: string
  table: '31.1' | '31.2' | string
  pages: string
  note: string
  adult_only: boolean
  flags: string[]
  footnotes: Record<string, string>
  sections: { label: string; rows: { egfr: string; dose: string; interval: string }[] }[]
}

export type DrugRefEntryDraft = Omit<DrugRefEntry, 'id'>

export interface DialysisRefEntry {
  id: string
  medication: string
  indication?: string | null
  pediatricDose?: string | null
  route?: string | null
  frequency?: string | null
  maxDose?: string | null
  notes?: string | null
}

export type DialysisRefEntryDraft = Omit<DialysisRefEntry, 'id'>

export type ReferenceAttachmentCategory = 'drug' | 'dialysis'

export interface ReferenceAttachment {
  id: string
  category: ReferenceAttachmentCategory
  entryId?: string | null
  storagePath: string
  filename?: string | null
  createdAt: string
}

export interface ChecklistTemplate {
  id: string
  name: string
  description?: string | null
}

export type ChecklistTemplateDraft = Omit<ChecklistTemplate, 'id'>

export interface ChecklistItem {
  id: string
  templateId: string
  itemIndex: number
  section?: string | null
  label: string
}

export interface ChecklistCompletion {
  itemId: string
  checked: boolean
}

export interface StudyLink {
  label: string
  url: string
}

export interface AcademyTopic {
  id: string
  category?: string | null
  parentTopicId?: string | null
  name: string
  summary?: string | null
  keyPoints: string[]
  studyLinks: StudyLink[]
  presentation?: string | null
  reasoning?: string | null
  tests?: string | null
  interpretation?: string | null
  imaging?: string | null
  treatment?: string | null
  redFlags?: string | null
  pearls?: string | null
  selfTest?: string | null
  caseStem?: string | null
  caseQuestions: string[]
  caseDiscussion?: string | null
  /** «📝 یادداشت من» (Topic Hub) */
  myNotes?: string | null
  /** set when the topic is edited by hand in the app */
  editedAt?: string | null
}

export type AcademyTopicDraft = Omit<AcademyTopic, 'id'>

export type AcademyAttachmentKind = 'pdf' | 'audio' | 'image' | 'other'

export interface AcademyAttachment {
  id: string
  topicId: string
  storagePath: string
  filename?: string | null
  kind: AcademyAttachmentKind
  createdAt: string
}

export type AcademyAttachmentDraft = Omit<AcademyAttachment, 'id' | 'createdAt'>

export interface TopicPatientLink {
  topicId: string
  patientId: string
  linkedAt: string
  notes?: string | null
}

export interface ReviewHistoryEntry {
  date: string
  rating: 'easy' | 'moderate' | 'difficult'
}

export interface SrsState {
  intervalIndex: number
  lastReviewed: string | null
  nextReview: string | null
  reviewHistory: ReviewHistoryEntry[]
}

export interface AcademyProgress extends SrsState {
  topicId: string
}

export type AcademyCardKind = 'cloze' | 'cell'

export interface AcademyCard extends SrsState {
  id: string
  topicId: string
  kind: AcademyCardKind
  sectionKey?: string | null
  bookPage?: number | null
  prompt: string
  answer: string
  createdAt: string
}

export type AcademyCardDraft = Pick<AcademyCard, 'topicId' | 'kind' | 'sectionKey' | 'bookPage' | 'prompt' | 'answer'>

// --- Academy v2: Library (book) / Reader / Review -------------------------

export type LibraryBookKind = 'book' | 'guideline' | 'center_protocol' | 'domestic_protocol' | 'pharmacopoeia' | 'conference'

export interface GuidelineHighlight {
  label: string
  text: string
  /** 'pearl' | 'flag' | 'info' -- picks the chip colour. */
  tone?: string | null
}

export interface LibraryBook {
  id: string
  title: string
  edition?: string | null
  publisher?: string | null
  year?: number | null
  editors: string[]
  totalPages?: number | null
  createdAt: string
  /** 'guideline' and 'conference' rows live in their own Academy tabs, not the book switcher. */
  kind?: LibraryBookKind
  slug?: string | null
  organization?: string | null
  docStatus?: string | null
  citation?: string | null
  scope?: string | null
  summary?: string | null
  highlights?: GuidelineHighlight[]
  /** Original PDF in the chapter-figures bucket (userId/guidelines/...); for a conference, the slide file (.pdf or .pptx). */
  pdfPath?: string | null
  /** Conferences only: the book chapter these slides belong to. */
  sourceChapterId?: string | null
}

export type LibraryBookDraft = Omit<
  LibraryBook,
  'id' | 'createdAt' | 'kind' | 'slug' | 'organization' | 'docStatus' | 'citation' | 'scope' | 'summary' | 'highlights' | 'pdfPath' | 'sourceChapterId'
>

export type LibraryChapterStatus = 'unread' | 'reading' | 'read' | 'carded' | 'mastered'

export interface LibraryChapter {
  id: string
  bookId: string
  partRoman: string
  partTitle: string
  chapterNumber: number
  title: string
  startPage?: number | null
  endPage?: number | null
  pages?: number | null
  status: LibraryChapterStatus
  readingPct: number
  lastSection?: string | null
  note?: string | null
  subtitle?: string | null
  language?: string | null
  direction?: string | null
  noteFormat?: string | null
  importedAt?: string | null
  /** "جمع‌بندی بالینی" box shown at the end of the chapter (lib/clinicalSummary.ts). */
  clinicalSummary?: ClinicalSummary | null
}

export type LibraryChapterSeed = Pick<
  LibraryChapter,
  'bookId' | 'partRoman' | 'partTitle' | 'chapterNumber' | 'title' | 'startPage' | 'endPage' | 'pages'
>

// v1.4: a chapter imported in multiple independently-replaceable notes
// (`chapter_part:` in front matter) -- e.g. a textbook chapter covered by
// several atlas sessions. Each part has its own note/sections/progress;
// re-importing one replaces only that row (matched on chapter_id +
// partNumber). A chapter with no rows here behaves exactly as before
// (its note/readingPct/etc. live directly on LibraryChapter).
export interface LibraryChapterPart {
  id: string
  chapterId: string
  partNumber: number
  title?: string | null
  subtitle?: string | null
  note?: string | null
  noteFormat?: string | null
  language?: string | null
  direction?: string | null
  status: LibraryChapterStatus
  readingPct: number
  lastSection?: string | null
  importedAt?: string | null
  createdAt: string
}

// v1.3: one book figure (`![caption](figures/ch49-fig1.jpg){#ch49-fig1 .figure}`)
// uploaded to the `chapter-figures` Storage bucket. `figureKey` is the stable
// id so re-import replaces the same row/file instead of duplicating.
export interface LibraryChapterFigure {
  id: string
  chapterId: string
  figureKey: string
  storagePath: string
  caption?: string | null
  createdAt: string
}

// FSRS (spaced-repetition) scheduling state — the canonical shape lives here,
// same convention as SrsState above; lib/fsrs.ts imports and operates on it.
export type FsrsRating = 'again' | 'hard' | 'good' | 'easy'
export type FsrsStateValue = 0 | 1 | 2 | 3 // New | Learning | Review | Relearning

export interface FsrsReviewLogEntry {
  date: string
  rating: FsrsRating
}

export interface FsrsCardState {
  due: string
  stability: number | null
  difficulty: number | null
  elapsedDays: number
  scheduledDays: number
  reps: number
  lapses: number
  state: FsrsStateValue
  lastReview: string | null
  reviewHistory: FsrsReviewLogEntry[]
}

export type LibraryCardKind = 'cloze' | 'table_cell' | 'mcq' | 'patient_case' | 'basic' | 'clinical_scenario'

export interface McqChoice {
  label: string
  text: string
  correct: boolean
}

export interface McqOptions {
  choices: McqChoice[]
  explanation?: string | null
}

export interface PatientCaseVignetteStat {
  label: string
  value: string
  flag?: 'hi' | 'lo'
}

export interface PatientCaseVignette {
  stats: PatientCaseVignetteStat[]
}

// Phase 4: a case stem (card `front`) with step-by-step questions revealed
// one at a time -- diagnosis -> workup -> management, or whatever labels
// the import gives. `tags` on the card (e.g. "neonatal", "atypical") is how
// several scenario cards share one `topic` as different presentations.
export interface ClinicalScenarioStep {
  label: string
  question: string
  answer: string
}

export interface ClinicalScenarioOptions {
  steps: ClinicalScenarioStep[]
}

export type LibraryCardStatus = 'suggested' | 'approved'

export interface LibraryCard extends FsrsCardState {
  id: string
  chapterId: string
  kind: LibraryCardKind
  front: string
  back: string
  options?: McqOptions | PatientCaseVignette | ClinicalScenarioOptions | null
  sectionNumber?: string | null
  page?: number | null
  sourceText?: string | null
  patientId?: string | null
  status: LibraryCardStatus
  importKey?: string | null
  tags: string[]
  /** The "#### label" group a suggested card sat under in its exam panel (v1.1). */
  topic?: string | null
  /** From a trailing ⭐ on the bullet or its group label (v1.1). */
  highYield: boolean
  /** v1.3: a LibraryChapterFigure.figureKey, for cards in a "شکل" exam group. */
  figureKey?: string | null
  /** v1.4: the chapter_part this card was imported from, if the chapter has parts. */
  chapterPart?: number | null
  /** Review phase 1: set when this card mirrors a board_questions row (kept in sync by a DB trigger). */
  boardQuestionId?: string | null
  /** Step 4: 'ai_suggested' for AI-generated cards, so they can be told apart from textbook-import suggestions in review, even though both reuse status 'suggested'/'approved'. Null for manually-added cards. */
  source?: string | null
  createdAt: string
}

// Phase 3: why a card was graded "again" -- tagged at the moment of the
// miss so "My mistakes" can be filtered by cause, not just by chapter.
export type MistakeReason = 'knowledge_gap' | 'misread' | 'confused_similar' | 'guessed'

export interface LibraryCardMistake {
  id: string
  cardId: string
  chapterId: string
  reason: MistakeReason
  createdAt: string
}

export type LibraryCardDraft = Pick<
  LibraryCard,
  'chapterId' | 'kind' | 'front' | 'back' | 'options' | 'sectionNumber' | 'page' | 'sourceText' | 'patientId'
> &
  Partial<Pick<LibraryCard, 'status' | 'importKey' | 'tags' | 'topic' | 'highYield' | 'figureKey' | 'source'>>

export type LibraryHighlightKind = 'highlight' | 'note'

export interface LibraryHighlight {
  id: string
  chapterId: string
  sectionNumber?: string | null
  kind: LibraryHighlightKind
  text: string
  noteText?: string | null
  createdAt: string
}

export type LibraryHighlightDraft = Pick<LibraryHighlight, 'chapterId' | 'sectionNumber' | 'kind' | 'text' | 'noteText'>

export interface ReadingLogEntry {
  logDate: string
  pagesRead: number
}

export interface StudyNote {
  id: string
  title?: string | null
  content?: string | null
}

export type StudyNoteDraft = Omit<StudyNote, 'id'>

export interface Flashcard extends SrsState {
  id: string
  front: string
  back: string
  deck?: string | null
}

export type FlashcardDraft = Omit<Flashcard, 'id' | keyof SrsState>

// بیت روز — one classical Persian verse per day, archived with its date.
export interface DailyVerse extends SrsState {
  id: string
  shownOn: string
  verseKey: string
  poet: string
  line1: string
  line2: string
  source?: string | null
  memorized: boolean
}

export interface ReasoningCase {
  id: string
  title: string
  age?: number | null
  sex?: string | null
  chief?: string | null
  history?: string | null
  vitals?: string | null
  exam?: string | null
  labs?: string | null
  imaging?: string | null
  questions: string[]
  discussion?: string | null
}

export type ReasoningCaseDraft = Omit<ReasoningCase, 'id'>

export interface LabChallenge {
  id: string
  title: string
  values: Array<[string, string, string]>
  prompt?: string | null
  discussion?: string | null
}

export type LabChallengeDraft = Omit<LabChallenge, 'id'>

export interface ImagingChallenge {
  id: string
  category?: string | null
  context?: string | null
  questions?: string | null
  discussion?: string | null
  storagePath?: string | null
}

export type ImagingChallengeDraft = Omit<ImagingChallenge, 'id'>

export interface KnowledgeGap {
  id: string
  topic: string
  description?: string | null
  date: string
  priority?: string | null
  reviewDate?: string | null
  status?: string | null
}

export type KnowledgeGapDraft = Omit<KnowledgeGap, 'id'>

export type BoardQuestionType = 'mcq' | 'fill_blank' | 'matching' | 'true_false' | 'essay'

export interface BoardQuestionMatchItem {
  key: string
  text: string
}

export interface BoardQuestionMatchPair {
  left: string
  right: string
}

export interface BoardQuestion {
  id: string
  topic: string
  question: string
  type: BoardQuestionType
  options: string[]
  correctIndex: number | null
  fillAnswers?: string[] | null
  matchLeft?: BoardQuestionMatchItem[] | null
  matchRight?: BoardQuestionMatchItem[] | null
  matchAnswer?: BoardQuestionMatchPair[] | null
  allowReuse?: boolean | null
  tags?: string[] | null
  difficulty?: string | null
  taxonomy?: number | null
  explanation?: string | null
  createdAt: string
  /** Links this question to an Academy v2 chapter (library_chapters.id), same as library_cards.chapterId. */
  chapterId?: string | null
  /** true_false type's answer. */
  correctBool?: boolean | null
  /** essay type: shown after self-grading, no auto-grading. */
  modelAnswer?: string | null
  /** e.g. "آزمون درون‌بخشی" -- lets department-exam imports be filtered separately from other question sources. */
  source?: string | null
  /** Original file name, for traceability and the idempotent-import key. */
  sourceFile?: string | null
  sourceDate?: string | null
  /** false when the import's answer key didn't mark a clear answer (a guessed "correct" needs human confirmation). */
  answerVerified: boolean
  /** Stable "<chapterId>:<sourceFile>:<number>" key so re-importing the same file never duplicates rows. */
  importKey?: string | null
  /** 'pending' (AI-suggested, awaiting approval) is hidden from the real bank/practice/readiness everywhere until approved. Manual entries and file imports default to 'approved'. */
  reviewStatus: 'pending' | 'approved' | 'rejected'
}
export type BoardQuestionDraft = Omit<BoardQuestion, 'id' | 'createdAt' | 'answerVerified' | 'reviewStatus'> & {
  answerVerified?: boolean
  reviewStatus?: 'pending' | 'approved' | 'rejected'
}

export interface BoardQuestionAttempt {
  id: string
  questionId: string
  selectedIndex: number
  isCorrect: boolean
  attemptedAt: string
}
export type BoardQuestionAttemptDraft = Omit<BoardQuestionAttempt, 'id' | 'attemptedAt'>

export interface PersonalCase {
  id: string
  sourcePatientId?: string | null
  title: string
  createdDate: string
  diagnosisContext?: string | null
  presentation?: string | null
  findings?: string | null
  labPattern?: string | null
  imaging?: string | null
  workingDx?: string | null
  pearls?: string | null
  whatLearned?: string | null
  questionsForFurtherStudy?: string | null
}

export type PersonalCaseDraft = Omit<PersonalCase, 'id'>

export type ConsultSetting = 'inpatient' | 'outpatient'

export interface AttendingConsult {
  id: string
  patientId?: string | null
  consultDate: string
  setting?: ConsultSetting | null
  chiefComplaint?: string | null
  historySummary?: string | null
  examSummary?: string | null
  labsSummary?: string | null
  yourAssessment?: string | null
  attendingName?: string | null
  attendingApproach?: string | null
  diagnosisFinal?: string | null
  notes?: string | null
  builtCaseId?: string | null
  // Consults section (consults_migration.sql)
  /** identifying fields: stored only here, never sent to the AI */
  patientName?: string | null
  fileNo?: string | null
  patientAge?: string | null
  patientSex?: string | null
  ward?: string | null
  consultQuestion?: string | null
  yourPlan?: string | null
  attendingPlan?: string | null
  aiConversationId?: string | null
}
export type AttendingConsultDraft = Omit<AttendingConsult, 'id'>

// Pediatric HD lung-ultrasound volume-assessment study
export type LusStudyGroup = 'group1_standard' | 'group2_lus_guided'

export interface LusStudyEnrollment {
  id: string
  patientId: string
  // null = enrolled, awaiting allocation (assigned after the baseline scans)
  studyGroup: LusStudyGroup | null
  allocationDate?: string | null
  enrollmentDate: string
  notes?: string | null
  consentDate?: string | null
  childAssent?: boolean | null
  randomizationCode?: string | null
  inclusionCriteria?: string[]
  exclusionCriteriaPresent?: string[]
  dialysisModality?: DialysisModality | null
  vascularAccess?: VascularAccess | null
  sessionsPerWeek?: number | null
  comorbidities?: string[]
  baselineAntihypertensives?: string | null
  baselineAntihypertensiveCount?: number | null
  studyStatus?: LusStudyStatus
  withdrawalDate?: string | null
  withdrawalReason?: LusWithdrawalReason | null
  // Allocation & baseline confounders
  stratum?: string | null
  matchedPair?: string | null
  allocatedBy?: string | null
  usualHdSchedule?: string | null
  baselineResidualUrineMl?: number | null
  baselineEchoDate?: string | null
  baselineLvefPct?: number | null
  baselineLvh?: boolean | null
  baselinePulmonaryHtn?: boolean | null
}
// One antihypertensive the child takes at a time point (entered by the
// clinician; the app does not suggest doses).
export interface AntihypertensiveEntry {
  drug: string
  dose: string
  unit: string
  frequency: string
}

export type LusStudyEnrollmentDraft = Omit<LusStudyEnrollment, 'id'>

export type DialysisModality = 'hd' | 'hdf'
export type VascularAccess = 'avf' | 'avg' | 'tunneled_cvc' | 'non_tunneled_cvc'
export type LusStudyStatus = 'active' | 'completed' | 'withdrawn'
export type LusWithdrawalReason =
  | 'transplant'
  | 'transfer'
  | 'death'
  | 'switch_to_pd'
  | 'non_cooperation'
  | 'consent_withdrawn'
  | 'other'
export type LusImageQuality = 'adequate' | 'limited' | 'inadequate'
export type IvcImpression = 'plethoric' | 'normal' | 'collapsed'
export type LusIvcAgreement =
  | 'concordant_overload'
  | 'concordant_no_overload'
  | 'discordant_lus_only'
  | 'discordant_ivc_only'
  | 'lus_congestion_ivc_collapsed'

export type InvestigatorVolumeAssessment = 'euvolemia' | 'persistent_overload' | 'possible_hypovolemia' | 'indeterminate'
export type LusGuidedDecision = 'decrease' | 'increase' | 'no_change'
export type SuggestedLusDecision = 'decrease' | 'increase' | 'no_change' | 'review'
export type SafetyCheck = 'stable' | 'concern' | 'indeterminate'
export type PhysicianConfirmation = 'confirmed' | 'not_confirmed' | 'required_review'

export interface LusZoneScores {
  r1: number | null
  r2: number | null
  r3: number | null
  r4: number | null
  r5: number | null
  r6: number | null
  l1: number | null
  l2: number | null
  l3: number | null
  l4: number | null
  l5: number | null
  l6: number | null
}

export interface LusStudySession {
  id: string
  patientId: string
  sessionDate: string
  heightCm?: number | null
  bsaM2?: number | null

  preHdWeightKg?: number | null
  targetWeightKg?: number | null
  preHdWeightAboveTargetKg?: number | null
  preHdEdema?: boolean | null
  preHdDyspnea?: boolean | null
  preHdCrackles?: boolean | null

  preLus: LusZoneScores
  preLusTotal?: number | null

  preIvcMaxMm?: number | null
  preIvcMinMm?: number | null
  preIvcRespVariationPct?: number | null
  preIvcMaxBsa?: number | null
  preHdSbp?: number | null
  preHdDbp?: number | null
  residualUrineOutputMl?: number | null

  dialysisDurationHours?: number | null
  ufVolumeMl?: number | null
  ufRateMlKgH?: number | null
  previousPostHdWeightKg?: number | null
  interdialyticWeightGainKg?: number | null
  intradialyticHypotension?: boolean | null
  intradialyticMuscleCramp?: boolean | null
  salineBolusRequired?: boolean | null
  ufInterruption?: boolean | null
  earlyTermination?: boolean | null

  postHdWeightKg?: number | null
  weightLossKg?: number | null
  weightLossPct?: number | null
  postHdWeightVsDryKg?: number | null

  postLus: LusZoneScores
  postLusTotal?: number | null
  lusChange?: number | null
  lusChangePct?: number | null

  postIvcMaxMm?: number | null
  postIvcMinMm?: number | null
  postIvcRespVariationPct?: number | null
  postIvcMaxBsa?: number | null
  ivcMaxChangeMm?: number | null
  ivcMinChangeMm?: number | null
  ivcRespVariationChangePct?: number | null
  postHdSbp?: number | null
  postHdDbp?: number | null

  postHdEdema?: boolean | null
  postHdDyspnea?: boolean | null
  postHdCrackles?: boolean | null
  investigatorVolumeAssessment?: InvestigatorVolumeAssessment | null

  dryWeightReassessmentNeeded?: boolean | null
  suggestedDecision?: SuggestedLusDecision | null
  lusGuidedDecision?: LusGuidedDecision | null
  dryWeightAdjustmentKg?: number | null
  adjustmentReason: string[]
  safetyCheck?: SafetyCheck | null
  physicianConfirmation?: PhysicianConfirmation | null

  // Protocol time point & measurement conditions
  studyDay?: number | null
  midWeekSession?: boolean | null
  lusOperator?: string | null
  operatorBlinded?: boolean | null
  lusImageQuality?: LusImageQuality | null
  postLusMinutesAfterHd?: number | null

  // Vitals / exam
  preHdHeartRate?: number | null
  preHdRespRate?: number | null
  preHdSpo2?: number | null
  preHdHepatomegaly?: boolean | null
  postHdHeartRate?: number | null
  postHdSpo2?: number | null

  // LUS-IVC agreement
  preIvcImpression?: IvcImpression | null
  postIvcImpression?: IvcImpression | null
  preLusIvcAgreement?: LusIvcAgreement | null
  postLusIvcAgreement?: LusIvcAgreement | null

  // Weight deviation from target (primary outcome)
  preWeightDeviationPct?: number | null
  postWeightDeviationPct?: number | null
  interdialyticWeightGainPct?: number | null

  // Blood pressure (AAP 2017 classification)
  preSbpIndex?: number | null
  preDbpIndex?: number | null
  preBpCategory?: string | null
  postSbpIndex?: number | null
  postDbpIndex?: number | null
  postBpCategory?: string | null
  intradialyticNadirSbp?: number | null
  intradialyticNadirDbp?: number | null
  interdialyticHomeSbp?: number | null
  interdialyticHomeDbp?: number | null
  antihypertensiveCount?: number | null
  antihypertensiveChanged?: boolean | null
  antihypertensiveChangeNote?: string | null

  // Dialysis prescription
  plannedUfMl?: number | null
  bloodFlowMlMin?: number | null
  dialysateSodium?: number | null
  dialysateTempC?: number | null

  // Safety
  intradialyticSymptoms: string[]
  salineVolumeMl?: number | null
  hospitalization?: boolean | null
  extraDialysisSession?: boolean | null
  adverseEventNote?: string | null

  // Labs
  labUreaPre?: number | null
  labUreaPost?: number | null
  urrPct?: number | null
  spKtV?: number | null
  labHb?: number | null
  labAlbumin?: number | null
  labSodium?: number | null
  labPotassium?: number | null
  labNtProbnp?: number | null

  // Intervention fidelity
  newTargetWeightKg?: number | null
  adjustmentStep?: number | null
  bpGatePassed?: boolean | null
  adjustmentImplemented?: boolean | null

  // Confounders, contamination & blinded re-reading
  interdialyticIntervalHours?: number | null
  hdStartTime?: string | null
  longInterdialyticInterval?: boolean | null
  currentRespInfection?: boolean | null
  fever?: boolean | null
  dialysisMachine?: string | null
  cointerventions: string[]
  antihypertensives?: AntihypertensiveEntry[]
  dwDecidedBy?: string | null
  decisionMakerSawLus?: boolean | null
  clipsSaved?: boolean | null
  blindedReader?: string | null
  blindedPreLusTotal?: number | null
  blindedPostLusTotal?: number | null
  excludedFromPrimary?: boolean | null
  exclusionReasons: string[]

  notes?: string | null
  createdAt: string
  // last server-side change (set by a trigger); used to drop stale on-device drafts
  updatedAt?: string | null
}
export type LusStudySessionDraft = Omit<LusStudySession, 'id' | 'createdAt' | 'updatedAt'>

export type CaseLogRole = 'managed' | 'performed' | 'assisted' | 'observed' | 'consulted'

export interface CaseLogEntry {
  id: string
  patientId?: string | null
  date: string
  category: string
  diagnosis: string
  role: CaseLogRole
  procedure?: string | null
  setting?: string | null
  notes?: string | null
}

export type CaseLogEntryDraft = Omit<CaseLogEntry, 'id'>

export type AcademicActivityStatus =
  | 'planned'
  | 'completed'
  | 'submitted'
  | 'under_review'
  | 'revision_requested'
  | 'accepted'
  | 'published'
  | 'rejected'

export interface AcademicActivity {
  id: string
  category: string
  title: string
  role?: string | null
  venue?: string | null
  date: string
  status?: AcademicActivityStatus | null
  notes?: string | null
}
export type AcademicActivityDraft = Omit<AcademicActivity, 'id'>

export interface PatientDocument {
  id: string
  patientId: string
  storagePath: string
  filename?: string | null
  createdAt: string
}

export interface UrineOutputEntry {
  id: string
  patientId: string
  recordedAt: string
  volumeMl: number
  durationHours: number
  notes?: string | null
}

export type UrineOutputEntryDraft = Omit<UrineOutputEntry, 'id'>

export type NephroticEventType = 'diagnosis' | 'relapse' | 'remission' | 'no_response_4wk'

export interface NephroticEvent {
  id: string
  patientId: string
  date: string
  eventType: NephroticEventType
  duringTaper: boolean
  notes?: string | null
}

export type NephroticEventDraft = Omit<NephroticEvent, 'id'>

export interface GrowthEntry {
  id: string
  patientId: string
  date: string
  heightCm?: number | null
  weightKg?: number | null
  headCircCm?: number | null
  bpSystolic?: number | null
  bpDiastolic?: number | null
}

export type GrowthEntryDraft = Omit<GrowthEntry, 'id'>

export interface HdSession {
  id: string
  patientId: string
  date: string
  preWeightKg?: number | null
  postWeightKg?: number | null
  ufGoalMl?: number | null
  ufAchievedMl?: number | null
  durationHours?: number | null
  bpPre?: string | null
  bpPost?: string | null
  accessType?: string | null
  complications?: string | null
  notes?: string | null
  createdAt: string
}

export type HdSessionDraft = Omit<HdSession, 'id' | 'createdAt'>

export type PdModality = 'CAPD' | 'APD'

export interface PdPrescription {
  id: string
  patientId: string
  date: string
  modality?: PdModality | null
  fillVolumeMl?: number | null
  exchangesPerDay?: number | null
  dwellHours?: number | null
  dextrosePct?: string | null
  notes?: string | null
  createdAt: string
}

export type PdPrescriptionDraft = Omit<PdPrescription, 'id' | 'createdAt'>

export type PeritonitisOutcome = 'resolved' | 'catheter_removed' | 'relapse' | 'ongoing'

export interface PdPeritonitisEpisode {
  id: string
  patientId: string
  onsetDate: string
  organism?: string | null
  antibioticRegimen?: string | null
  resolutionDate?: string | null
  outcome?: PeritonitisOutcome | null
  notes?: string | null
  createdAt: string
}

export type PdPeritonitisEpisodeDraft = Omit<PdPeritonitisEpisode, 'id' | 'createdAt'>

export interface Vaccination {
  id: string
  patientId: string
  vaccineName: string
  isLive: boolean
  doseNumber?: string | null
  dateGiven: string
  notes?: string | null
  createdAt: string
}
export type VaccinationDraft = Omit<Vaccination, 'id' | 'createdAt'>

export interface ReadingItem {
  id: string
  title: string
  source?: string | null
  dateRead: string
  review3dDone: boolean
  review7dDone: boolean
  review14dDone: boolean
  review30dDone: boolean
  review90dDone: boolean
  topicId?: string | null
  // Leitner-box fields, used only for items saved from a quiz/case question
  // (see ReadingItemFromQuestionDraft) instead of the fixed checkpoint
  // schedule above. `origin` names the section the question came from and
  // doubles as the flag for "this item uses Leitner scheduling".
  answer?: string | null
  origin?: string | null
  intervalIndex?: number | null
  lastReviewed?: string | null
  nextReview?: string | null
  reviewHistory?: ReviewHistoryEntry[]
}

export type ReadingItemDraft = Omit<ReadingItem, 'id'>

export interface ReadingItemFromQuestionDraft {
  title: string
  answer: string
  origin: string
}

export type ReviewCheckpointKey = 'review3dDone' | 'review7dDone' | 'review14dDone' | 'review30dDone' | 'review90dDone'

export interface ResearchProject {
  id: string
  name: string
  createdDate: string
  overview?: string | null
  researchQuestion?: string | null
  objectives?: string | null
  studyDesign?: string | null
  inclusion?: string | null
  exclusion?: string | null
  notes?: string | null
  literature?: string | null
  progress?: string | null
}

export type ResearchProjectDraft = Omit<ResearchProject, 'id'>

export type ResearchFieldType =
  | 'Text'
  | 'Number'
  | 'Date'
  | 'Checkbox'
  | 'Radio'
  | 'Dropdown'
  | 'Multiple Choice'
  | 'Laboratory'
  | 'Calculated Field'
  | 'Image Upload'
  | 'File Upload'

export interface ResearchField {
  id: string
  projectId: string
  label: string
  type: ResearchFieldType
  required: boolean
  options?: string[] | null
  formula?: string | null
  orderIndex: number
}

export type ResearchFieldDraft = Omit<ResearchField, 'id'>

export interface ResearchRecord {
  id: string
  projectId: string
  date: string
  values: Record<string, unknown>
  patientId?: string | null
}

export type ResearchRecordDraft = Omit<ResearchRecord, 'id'>

export interface UserSettings {
  anemiaHbThreshold: number
  acidosisPhThreshold: number
  acidosisHco3Threshold: number
  ckdMbdCaLow: number
  ckdMbdCaHigh: number
  ckdMbdPthHigh: number
  ckdMbdPthLow: number
  ckdMbdVitDDeficient: number
  ckdMbdVitDInsufficient: number
  ckdMbdBicarbLow: number
  phosphateUnder1y: number
  phosphateAge1to3: number
  phosphateAge3to10: number
  phosphateAge10to17: number
  phosphateAdult: number
  biopsyPlateletMin: number
  biopsyInrMax: number
  husLdhUpperLimit: number
  readingDailyGoal: number
  dailyNewCardLimit: number
  /** Max due cards per review session; 0 = unlimited. */
  dailyReviewLimit: number
  /** FSRS target retention (0-1), e.g. 0.9 = schedule reviews to keep ~90% recall. */
  targetRetention: number
  /** Phase 5: the board exam date, for the exam-plan countdown. YYYY-MM-DD, or null if unset. */
  examDate: string | null
  lastBackupAt?: string | null
  /** v1.6 (section 10.4): show the "🧩 n" reverse-link badge on anchored paragraphs in the Reader. */
  showParagraphQuestionBadges: boolean
}
