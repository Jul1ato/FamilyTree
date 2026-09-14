import type { Locale } from "./locales";
export type { Locale } from "./locales";
import pl from "./pl.json";

// English is the canonical shape — Dutch must have exactly the same keys.
const en = {
  presenceOnline: "Online",
  presenceOnlineHint: "Active in the app within the last 90 seconds",
  presenceUnknown: "Last seen unavailable",
  presenceLastSeen: "Last seen {date}",
  // Meta
  appName: "Family Tree",
  appDescription: "Interactive, multi-tenant family tree",

  // Language switcher
  switchLang: "English",

  // Header / nav
  navBackToTrees: "← trees",
  navTree: "Tree",
  navSources: "Sources",
  navInsights: "Insights",
  navMembers: "Members",
  navMenu: "Menu",
  navTreeNavigation: "Tree navigation",
  navMembersInvite: "Members & invites",
  navManage: "Manage",
  navMore: "More",
  navExplore: "Explore",
  navFamily: "Family",
  navTreeTools: "Tree tools",
  navSettings: "Settings",
  navTrash: "Trash",
  navPrivacy: "Privacy",
  navExport: "Export",
  navEmails: "Emails",
  navHealth: "Health report",
  navTools: "Tools",
  navOpenTree: "Open tree",
  navSearchPerson: "Search a person",
  navPrint: "Print / PDF",
  navShare: "Share",
  navImportGedcom: "Import GEDCOM (new tree)",
  navAskAi: "Ask AI",
  navColorize: "Colorize a photo",
  navWeerzien: "Weerzien",
  navToolNotAvailable: "Not available for this person",
  personPickerTitle: "Find a person",
  personPickerPlaceholder: "Search by name…",
  personPickerNoResults: "No matches",
  personPickerSearching: "Searching…",
  personPickerError: "Search failed — try again",

  // Trees list page
  yourTrees: "Your trees",
  yourRole: "Your role",
  yourRoleBadge: "Your role: {role}",
  renameTree: "Rename tree",
  renameTreeTitle: "Rename family tree",
  renameTreeHelp:
    "Choose a new name for this tree. Only the owner can rename it.",
  renameTreeEmpty: "Enter a name.",
  treeNameLabel: "Tree name",
  importHzb: "Import a tree",
  newTree: "New tree",
  // Cross-tree search on the overview. The placeholder names the years
  // outright: it is the one thing about this box a user will not guess.
  searchAllTreesPlaceholder: "Search all your trees — name, or name and year",
  searching: "Searching…",
  searchAllTreesFailed: "Search is unavailable right now. Try again shortly.",
  searchTruncated:
    "Showing the closest matches. Add a surname or a year to narrow it down.",
  newTreeTitle: "Create a family tree",
  newTreeHelp:
    "Start with an empty tree, then add people from the visual tree. Or import a Haza-Data .hzb or GEDCOM file instead.",
  newTreeChooseHow: "How would you like to start?",
  newTreePlaceholder: "e.g. De Groot family",
  createTree: "Create tree",
  orImportHzb: "Prefer to import a .hzb or GEDCOM file?",
  startFromScratchTitle: "Start from scratch",
  startFromScratchHelp:
    "Begin with an empty tree and add people one at a time, starting with yourself.",
  importFileTitle: "Import a file",
  importFileHelp: "Already have a Haza-Data .hzb or GEDCOM export? Bring it in directly.",
  importFileCta: "Import a .hzb or GEDCOM file →",
  signOut: "Sign out",
  noTreesYetBefore: "You don't have any trees yet.",
  noTreesYetCreate: "Create your first tree",
  noTreesYetOrImport: "or import a .hzb file",
  signedInAsHint:
    "Signed in as {email}. If you expected to see a shared tree, confirm this is the same email that accepted the invite — or ask the owner for a new invite link.",

  // /t/{id}/start — zero-people tree
  startPageTitle: "Add your first person",
  startPageHelp: "Start with anyone — you can add the rest from the visual tree.",
  addFirstPerson: "Add person",
  emptyTreeViewerWaiting: "This tree doesn't have anyone in it yet. Ask an owner or editor to add the first person.",
  emptyTreeTitle: "This tree is empty",
  emptyTreeHelp: "Add the first person to get started.",

  // /t/{id}/start — onboarding wizard
  wizardStepLabel: "Step {current} of {total}",
  wizardBack: "Back",
  wizardContinue: "Continue",
  wizardSkipStep: "Skip this step",
  wizardSkipPerson: "I don't know / skip",
  wizardDoLater: "I'll do this later",
  wizardAboutTitle: "Who is this tree about?",
  wizardAboutHelp: "This decides how we'll ask about the people around them.",
  wizardAboutMyself: "Myself",
  wizardAboutSomeoneElse: "Someone else",
  wizardRootTitleSelf: "Let's start with you",
  wizardRootTitleOther: "Let's start with them",
  wizardRootHelp: "Just a name is enough to begin — add more if you have it.",
  wizardBirthDateLabel: "Birth date",
  wizardDeathDateLabel: "Death date",
  wizardBirthPlaceLabel: "Birth place",
  wizardOptionalHint: "Optional",
  wizardLivingLabel: "Still living",
  wizardWhyWeAsk:
    "Even a rough year or a town name is enough to search archives for records later.",
  wizardParentsTitleSelf: "Your parents",
  wizardParentsTitleOther: "Their parents",
  wizardParentsHelp: "Add either one, or both — whatever you know.",
  wizardFatherLabel: "Father",
  wizardMotherLabel: "Mother",
  wizardGrandparentsTitle: "Grandparents",
  wizardGrandparentsHelp: "The further back you go, the more records tend to turn up.",
  wizardFathersFather: "Father's father",
  wizardFathersMother: "Father's mother",
  wizardMothersFather: "Mother's father",
  wizardMothersMother: "Mother's mother",
  wizardGrandparentsSideSkipped: "Add {parent} first to record their parents.",
  wizardDiscoveryTitle: "Searching for records",
  wizardDiscoveryHelp:
    "We're checking archives for records about the people you just added.",
  wizardDiscoveryFound: "{count} possible records about {name}",
  wizardDiscoveryNothing: "Nothing turned up for {name} — that's normal with limited details.",
  wizardDiscoverySearching: "Searching for {name}…",
  wizardDiscoveryReview: "Review",
  wizardDiscoveryLivingNote:
    "Living people are never searched — discoveries come from your deceased ancestors only.",
  wizardDiscoveryLater: "You can search for records any time from a person's page.",
  wizardDiscoveryRetry: "Try again",
  wizardDiscoveryApplied: "Applied — {count} updated",
  wizardDoneTitle: "Your tree is ready",
  wizardDoneSummary: "You've added {count} people. Add more any time from the visual tree.",
  wizardOpenTree: "Open my tree",
  wizardPreviewTitle: "Preview",
  wizardPreviewEmptySlot: "Not added yet",
  wizardPartnerLinked: "Linked as partners",

  // Account menu / page
  accountMenu: "Account menu",
  signedIn: "Signed in",
  language: "Language",
  account: "Account",
  settings: "Settings",
  accountIntro: "Your profile, account details, language, and session.",
  profile: "Profile",
  session: "Session",
  signedInWithEmail: "Signed in with email",
  signedInWithGoogle: "Signed in with Google",
  displayName: "Display name",
  displayNameHelp:
    "Shown to other members of trees you share. Leave blank to use your email.",
  displayNamePlaceholder: "e.g. Julian de Groot",
  displayNameSaved: "Saved.",
  accountAboutTitle: "About",
  accountBioLabel: "Bio",
  accountBioHelp: "Shown on your profile, to members of trees you share.",
  accountLocationLabel: "Location",
  accountLocationPlaceholder: "e.g. Rotterdam",
  accountAboutSaved: "Saved.",
  save: "Save",
  saving: "Saving…",
  forgotPassword: "Forgot password?",
  forgotPasswordTitle: "Reset your password",
  forgotPasswordHelp:
    "Enter your email and we'll send you a link to choose a new password.",
  forgotPasswordSent:
    "If an account exists for {email}, a reset link is on its way. Check your inbox and spam folder.",
  forgotPasswordSentTitle: "Check your email",
  forgotPasswordSendAgain: "Didn't get it? Send another link",
  sendResetLink: "Send reset link",
  resetPasswordTitle: "Choose a new password",
  resetPasswordHelp: "You're signed in as {email}. Pick a new password below.",
  setNewPassword: "Set new password",
  changeEmail: "Change email",
  changeEmailHelp:
    "We'll send a confirmation link to the new address. The change takes effect once you click it.",
  newEmail: "New email",
  changeEmailSent: "Confirmation link sent to {email}.",
  changePassword: "Change password",
  changePasswordHelp: "Enter your current password, then your new one.",
  currentPassword: "Current password",
  newPassword: "New password",
  confirmNewPassword: "Confirm new password",
  passwordsDontMatch: "Passwords don't match.",
  passwordChanged: "Password updated.",
  wrongCurrentPassword: "Current password is incorrect.",
  twoFactor: "Two-factor authentication",
  twoFactorHelp:
    "Adds a second step on top of your password: a security key, Touch ID, or a 6-digit code from an authenticator app.",
  yesDisable: "Yes, disable",
  cancel: "Cancel",
  preparing: "Preparing…",
  verifyAndEnable: "Verify & enable",
  verificationCode: "Verification code",
  manualKey: "Manual setup key",
  twoFactorStep1:
    "Install an authenticator app (Google Authenticator, 1Password, Authy).",
  twoFactorStep2: "Scan the QR code, or paste the manual key.",
  twoFactorStep3: "Enter the 6-digit code your app shows to confirm.",
  twoFactorEnabledOk: "Two-factor authentication enabled.",
  twoFactorDisabledOk: "Two-factor authentication disabled.",
  statusEnabled: "Enabled",
  statusDisabled: "Not enabled",
  twoFactorPromptHelp:
    "Open your authenticator app and enter the 6-digit code.",
  verifyAndContinue: "Verify & continue",

  // Two-factor: multiple methods (security keys, Touch ID, authenticator apps)
  twoFactorMethodsTitle: "Your methods",
  twoFactorAddApp: "Add authenticator app",
  twoFactorAddKey: "Add security key or Touch ID",
  twoFactorKeyNeedsApp:
    "Set up an authenticator app first, then add your security key. The app is your backup if the key is ever lost — and it is what stops someone who already knows your password from quietly adding a key of their own.",
  twoFactorRemoveNeedsKeysFirst:
    "This authenticator app is what protects your security keys. Remove your keys first, or add a second authenticator app.",
  twoFactorKeyRegisterNow: "Register this key",
  twoFactorKeyHelp:
    "A security key (YubiKey and similar), Touch ID, Face ID or Windows Hello. Phishing-resistant: it only works on this site.",
  twoFactorKeyName: "Name this key",
  twoFactorKeyNamePlaceholder: "e.g. YubiKey on my keyring",
  twoFactorKeyEnrolledOk: "Security key added.",
  twoFactorKeyRegistering: "Follow your browser's prompt…",
  twoFactorRemove: "Remove",
  twoFactorRemoveConfirm: "Remove this method?",
  twoFactorRemoveLastWarning:
    "This is your only second factor. Removing it turns two-factor authentication off for this account.",
  twoFactorRemovedOk: "Method removed.",
  twoFactorBackupNudge:
    "You have only one method. Add a backup — if you lose this one, only a manual reset can get you back in.",
  twoFactorMaxReached:
    "You've reached the maximum of {max} methods. Remove one before adding another.",
  twoFactorSomethingWentWrong:
    "Something went wrong just then. Try again in a moment.",
  twoFactorTooManyAttempts: "Too many attempts. Wait a moment and try again.",
  twoFactorMethodNotFound: "That method is no longer on your account.",
  twoFactorNotSignedIn: "You're not signed in any more. Sign in and try again.",
  twoFactorBadCode:
    "That code isn't right. Check your authenticator app and try again.",
  twoFactorUseKey: "Use your security key",
  twoFactorUseAppInstead: "Use an authenticator app instead",
  twoFactorUseKeyInstead: "Use a security key instead",
  twoFactorKeyPrompt:
    "Touch your security key, or use Touch ID / Windows Hello.",
  twoFactorKeyFailed:
    "Could not verify your security key. Try again, or use your authenticator app.",
  twoFactorKeyEnrollFailed:
    "Could not add that security key. Try again — and if your browser didn't ask you for it, check the key is plugged in.",
  twoFactorKeyDuplicate:
    "That security key is already registered. Use a different key, or check the list above.",
  twoFactorKeyUnsupported:
    "This browser can't use security keys. Try Chrome, Edge or Safari — or set up an authenticator app instead.",
  twoFactorReverify: "Re-verify two-factor",
  twoFactorNothingToVerify:
    "Two-factor isn't switched on for this account, so there is nothing to confirm here.",
  twoFactorContinue: "Continue",
  twoFactorNoUsableMethod:
    "Your account has a two-factor method this app can't ask you for, so there is nothing to enter here. Ask the tree owner to reset it — then you can set up a security key or an authenticator app.",
  twoFactorTypeKey: "Security key",
  twoFactorTypeApp: "Authenticator app",
  twoFactorTypePhone: "Phone",
  twoFactorAddedOn: "Added {date}",
  twoFactorUnnamedKey: "Unnamed key",
  mfaStepUpRequired: "Confirm your second factor first, then try again.",
  mfaStepUpStale:
    "For this action, verify your second factor again — the last check is more than 15 minutes old.",
  mfaStepUpUnavailable:
    "We could not verify your session just now. Try again in a moment.",

  // Import page
  importAFamilyTree: "Import a family tree",
  back: "Back",
  importDescBefore: "Upload a",
  importDescAfter:
    "backup file from Haza-Data. We'll parse the persons and relations and create a new tree you're the owner of. Expect 10–15 s for a tree of around 13 000 people.",
  treeName: "Tree name",
  treeNamePlaceholder: "e.g. Papa's side",
  dragDropFile: "Drag & drop a .hzb file here",
  orClickToBrowse: "or click to browse",
  pickDifferentFile: "Pick a different file",
  pickFileFirst: "Pick a .hzb file first.",
  giveTreeName: "Give the tree a name.",
  importing: "Importing…",
  import: "Import",
  importedLine:
    "Imported {persons} persons and {relations} relations in {seconds} s.",
  orphanSkipped: "({n} orphan relations skipped.)",
  redirecting: "Redirecting…",

  // GEDCOM export
  exportSettingsTitle: "Export this tree",
  exportIntro:
    "Download everything in this tree as a GEDCOM 5.5.1 file — the format Ancestry, FamilySearch, Gramps, MyHeritage and RootsMagic all read. Your data is yours; this is how it leaves.",
  exportIncludedHeading: "What the file contains",
  exportIncludedPersons: "{n} people, with names, dates and places",
  exportIncludedRelations:
    "{n} relationships, including marriages and divorces",
  exportIncludedEvents:
    "Life events — baptisms, burials, professions, residences and the rest",
  exportIncludedSources: "Sources and citations",
  exportIncludedHidden:
    "{n} hidden people. They ARE included: you can see them in the app, so an export of your own tree gives you your own tree.",
  exportExcludedHeading: "What the file cannot contain",
  exportExcludedMedical:
    "Health information. GEDCOM has no structure for it, and writing diagnoses as plain text into a file people email around is exactly what the encryption on those records exists to prevent.",
  exportExcludedPhotos:
    "Photos and portraits. GEDCOM can only reference a file path, which would be a path into our storage and useless to whoever opens the file.",
  exportExcludedApproxDates:
    "A date we could not express in GEDCOM syntax is written as a note in brackets. It is kept word for word, but other programs will show it as text rather than sort by it.",
  exportExcludedSameSex:
    "GEDCOM 5.5.1 has one husband slot and one wife slot per family. Same-sex couples keep both partners, but which one lands in which slot is arbitrary.",
  exportDownload: "Download GEDCOM",
  exportMfaNote:
    "Opens in a new tab. You will be asked to confirm your second factor first — this file is the most complete copy of your family's data the app can produce.",

  // GEDCOM import
  dragDropFileAny: "Drag & drop a .hzb or .ged file here",
  pickFileFirstAny: "Pick a .hzb or .ged file first.",
  importDescGedcom:
    "GEDCOM (.ged) files from Ancestry, FamilySearch, Gramps, MyHeritage or RootsMagic work too.",
  gedcomImportedTitle: "Import complete",
  gedcomImportedLine:
    "Imported {persons} persons, {relations} relations and {events} events in {seconds} s.",
  gedcomCountsHeading: "What was created",
  gedcomCountPlaces: "Places",
  gedcomCountPersons: "Persons",
  gedcomCountRelations: "Relations",
  gedcomCountEvents: "Events",
  gedcomCountSources: "Sources",
  gedcomCountCitations: "Source citations",
  gedcomSkippedHeading: "Skipped",
  gedcomSkippedOrphanRelations:
    "{n} relations whose people were not in the file",
  gedcomSkippedDuplicateRelations: "{n} duplicate relations merged",
  gedcomSkippedOrphanEvents: "{n} events with nothing to attach to",
  gedcomEncodingHeading: "Character set",
  gedcomEncodingLine: "Declared {declared}, read as {detected}.",
  gedcomEncodingUndeclared: "Not declared; read as {detected}.",
  gedcomVersionLine: "GEDCOM version {version}.",
  gedcomWarningsHeading: "Notes about this file",
  gedcomWarningsNone: "Nothing needed attention — every record mapped cleanly.",
  gedcomArchivedHeading: "Kept but not shown",
  gedcomArchivedLine:
    "{n} records carried tags this app has no place for. They are archived with the original file and will be written back out if you export this tree.",
  gedcomUnknownTagsLine: "Unrecognised tags: {tags}",
  gedcomStatsTruncated:
    "This list was shortened — the full detail is in the archived file.",
  gedcomOpenTree: "Open tree",
  gedcomBackToTrees: "Back to trees",
  gedcomWarningLine: "line {line}",
  gedcomWarningOccurrences: "{n}×",

  // GEDCOM warning codes. The importer persists a code and parameters, never
  // prose, so the same report reads correctly in either language.
  gedcomWarn_encoding_declared_mismatch:
    "The file said it was {declared} but the bytes are {detected}. We used the bytes.",
  gedcomWarn_encoding_undecodable_byte:
    "{count} characters could not be decoded and were replaced.",
  gedcomWarn_encoding_unknown_charset:
    "Unrecognised character set “{declared}”.",
  gedcomWarn_encoding_ansel_unknown_byte: "Unknown ANSEL byte {byte}.",
  gedcomWarn_line_too_long: "A line of {length} characters was skipped.",
  gedcomWarn_line_malformed: "A line could not be read.",
  gedcomWarn_level_jump:
    "The file skipped a level; the data was kept and reattached.",
  gedcomWarn_cap_lines:
    "The file has more lines than we read ({seen} of {limit}).",
  gedcomWarn_cap_records: "The file has more records than we read.",
  gedcomWarn_cap_depth: "Some deeply nested data was skipped.",
  gedcomWarn_cap_value_length: "A very long value was shortened.",
  gedcomWarn_missing_trailer:
    "The file ends without a trailer — it may be truncated.",
  gedcomWarn_missing_header: "The file has no header record.",
  gedcomWarn_date_unparsed:
    "A date was kept exactly as written but could not be read as a date.",
  gedcomWarn_date_calendar_escape:
    "A {calendar} calendar date was kept as written; we do not convert it.",
  gedcomWarn_date_phrase_only:
    "A date was written as free text and kept as written.",
  gedcomWarn_xref_dangling:
    "A {from} link pointed at {xref}, which is not in the file.",
  gedcomWarn_xref_duplicate:
    "{xref} is defined twice; the first definition was used.",
  gedcomWarn_parent_child_cycle:
    "Someone is their own ancestor ({length} steps). Imported as written.",
  gedcomWarn_extra_parents:
    "A person has {count} parents. All of them were kept.",
  gedcomWarn_second_name_aliased: "An extra name was saved as an alias event.",
  gedcomWarn_notes_truncated: "A note of {length} characters was shortened.",
  gedcomWarn_remarriage_collision:
    "A couple appears in more than one family. The later marriage was saved as events.",
  gedcomWarn_asso_duplicate:
    "An association recorded from both sides was merged.",
  gedcomWarn_duplicate_vital_event:
    "A second {tag} was saved as an event rather than replacing the first.",
  gedcomWarn_adoption_archived:
    "An adoption was saved as an event; the pedigree detail is archived.",
  gedcomWarn_sensitive_tag_archived:
    "A {tag} was archived rather than shown — identity numbers stay out of the timeline.",
  gedcomWarn_divorce_filing_not_ending:
    "A {tag} was saved as an event. It does not end the relationship on its own.",
  gedcomWarn_single_spouse_family:
    "A family with one spouse and no children was skipped.",
  gedcomWarn_same_sex_slot_assignment:
    "GEDCOM has one husband and one wife slot; both partners were kept.",
  gedcomWarn_version_not_551:
    "This is GEDCOM {version}. We read it as 5.5.1 and archived anything that did not fit.",

  // Tree dashboard
  dashboard: "Dashboard",
  persons: "Persons",
  relations: "Relations",
  placeholders: "N.N. placeholders",
  first10Persons: "First 10 persons",
  openVisualTree: "Open visual tree →",
  backToTrees: "Back to trees",

  // Trash page
  recentlyDeleted: "Recently deleted",
  backToTree: "Back to tree",
  nothingInTrash:
    "Nothing here. Deleted persons appear here so you can restore them.",
  restore: "Restore",
  restoring: "Restoring…",
  deleted: "Deleted",
  relationSingular: "relation",
  relationPlural: "relations",
  saved: "saved",
  restoredOk: 'Restored "{name}".',
  restoredWithSkipped:
    'Restored "{name}" but {n} {relations} skipped (the other endpoint no longer exists).',
  trashCount: "{count} in trash",
  selectAll: "Select all",
  selectRow: "Select {name}",
  selectedCount: "{count} selected",
  restoreSelected: "Restore ({count})",
  deleteSelected: "Delete ({count})",
  deleteSelectedTitle: "Delete {count} permanently?",
  deleteSelectedWarning:
    "These trash entries and the snapshots of their relations will be erased. After this, the deletions cannot be undone.",
  deleteSelectedPhrase: "delete {count} forever",
  typePhraseToConfirm: "Type “{phrase}” to confirm:",
  yesDeleteSelected: "Yes, delete",
  deletedSelectedOk: "Deleted {count} forever.",
  deletedSelectedPartial: "Deleted {deleted}, {failed} could not be deleted.",
  restoredCountOk: "Restored {count} from trash.",
  restoredAllWithSkipped:
    "Restored {restored}, but {skipped} relations couldn't be re-attached ({relations}).",
  restoredAllPartial: "Restored {restored}, {failed} could not be restored.",

  // Members page
  members: "Members",
  notOwnerMsg:
    "Only the tree owner can manage members and invites. Your current role:",
  notManagerMsg:
    "Only an admin (beheerder) or the tree owner can manage members and invites. Your current role:",
  membersCount: "Members ({count})",
  noMembersYet: "No members yet.",
  joined: "joined {date}",
  roleOwner: "owner",
  roleViewer: "viewer",
  roleEditor: "editor",
  roleAdmin: "admin",
  requestEditAccess: "Request edit access",
  accessRequested: "Access requested",
  accessRequestSent: "Request sent — the owner has been notified.",
  accessRequestFailed: "Couldn't send request. Try again.",
  accessRequestRateLimited: "Too many requests. Try again later.",
  sending: "Sending…",
  remove: "Remove",
  leaveTree: "Leave tree",
  leaveTreeConfirm: "Leave “{name}”? You will lose access until invited again.",
  leaveTreeConfirmYes: "Yes, leave",
  leavingTree: "Leaving…",
  thisTree: "this tree",
  leaveTreeSectionHint:
    "Remove your own access to this tree. You will need a new invite to rejoin.",
  roleChangedOk: "Role for {name} updated to {role}.",
  inviteRoleChangedOk: "Invite role updated to {role}.",
  inviteCreatedOk: "Invite link created.",
  inviteRevokedOk: "Invite link revoked.",
  memberRemovedOk: "{name} removed from this tree.",
  inviteLinkCopiedOk: "Invite link copied.",
  createInviteLink: "Create an invite link",
  roleLabel: "Role",
  viewerDescription: "Can see the tree",
  editorDescription: "Can see and edit",
  adminDescription: "Can edit and manage privacy",
  creating: "Creating…",
  createLink: "Create link",
  inviteEmailLabel: "Lock to email (optional)",
  inviteEmailPlaceholder: "name@example.com",
  inviteEmailHint:
    "If set, only an account with this email can accept the invite.",
  shareLinkExpires: "Share this link — it expires in 72 hours.",
  copied: "Copied",
  copy: "Copy",
  pendingInvites: "Pending invites ({count})",
  none: "None.",
  copyLink: "Copy link",
  revoke: "Revoke",
  expired: "expired",
  acceptedInvites: "Accepted ({count})",
  acceptedAt: "accepted {date}",
  membersSectionIntro:
    "People who have access to this tree. Change their role anytime.",
  membersSectionIntroReadonly:
    "People who have access to this tree. Only the owner can change roles or remove members.",
  invitesSectionTitle: "Invites ({count})",
  invitesSectionIntro:
    "Invite links you created: open links, plus one accepted entry per person (latest if they used several of your links).",
  inviteStatusPending: "Not accepted",
  inviteStatusAccepted: "Accepted",
  inviteStatusExpired: "Expired",
  inviteAwaitingAcceptance: "Waiting for someone to open the link",
  inviteAcceptedByRemoved: "Accepted (member since removed)",
  noInvitesYet: "No invites yet. Create a link above.",
  changeMemberRoleLabel: "Change role",
  changeInviteRoleLabel: "Invite role",

  // Privacy settings page
  privacySettingsTitle: "Privacy — hidden persons",
  privacySettingsIntro:
    "People on this list are hidden from everyone who opens the tree, except owners and admins who turn on “Show hidden” in the tree view. Unhiding brings them back for everyone.",
  noHiddenPersons:
    "No hidden persons yet. Use the checkbox in a person's edit drawer to hide them.",
  hiddenPersonsCount: "Hidden persons ({count})",
  unhide: "Unhide",
  working: "Working…",

  // Email settings page
  emailSettingsTitle: "Email updates",
  emailSettingsIntro:
    "How often this tree emails its members, and which of them it writes to. Everyone can still switch either email off for themselves in their own account settings — that always wins.",
  emailSettingsDigestTitle: "Change summary",
  emailSettingsDigestDesc:
    "What was added, edited or removed in the tree. Only sent when something actually changed.",
  emailSettingsStoryTitle: "Ancestor story",
  emailSettingsStoryDesc:
    "A short piece about one person who has died, written from what this tree records. A different person each time.",
  emailSettingsStoryAiNotice:
    "These emails are generated by an AI model from the records in this tree. It can get details wrong, or suggest connections nobody recorded. Every story says so at the top, and the tree itself stays the source.",
  emailSettingsFrequencyLabel: "How often",
  emailFreqOff: "Off",
  emailFreqDaily: "Every day",
  emailFreqWeekly: "Every week",
  emailFreqBiweekly: "Every two weeks",
  emailFreqMonthly: "Every month",
  emailSettingsRolesLabel: "Send to",
  emailSettingsRolesMin: "Pick at least one role, or set this email to “Off”.",
  emailSettingsPersonalNote:
    "Members who unsubscribed for themselves stay unsubscribed, whichever roles you pick here.",
  emailSettingsSave: "Save settings",
  emailSettingsSaving: "Saving…",
  emailSettingsSaved: "Saved.",
  emailSettingsFailed: "Couldn't save that. Try again.",

  // Invite landing page
  familyTreeInvite: "Family tree invite",
  invalidInvite: "This invite link isn't valid or has already expired.",
  goToYourTrees: "Go to your trees",
  inviteAlreadyUsed: "This invite has already been used.",
  openTree: 'Open "{name}"',
  inviteExpired: "This invite has expired. Ask the owner for a new one.",
  youveBeenInvitedTo: "You've been invited to",
  youllJoinAs: "You'll join as",
  signInToAccept: "Sign in to accept",
  createAccountAndAccept: "Create account & accept",
  signedInAs: "Signed in as {email}.",
  switchAccount: "Switch account",
  inviteSignedInWarning:
    "You are signed in as {email}. Accepting this invite will add the tree to this account. If the invite was meant for someone else, switch account first.",
  inviteAlreadyMemberWarning:
    "You are already a member of this tree as {role} (signed in as {email}). Accepting again won't change that — switch account if you meant to join with a different user.",
  inviteOwnLinkBlocked:
    "This is your own invite link. Share it with someone else — you can't accept it yourself.",
  inviteAlreadyMemberShort: "You're already a member of this tree.",
  joiningInvite: "Joining…",
  acceptInvite: "Accept invite",
  inviteAutoAcceptFailed:
    "We couldn't join you automatically. Try the button below.",

  // Login page
  createAnAccount: "Create an account",
  signInToContinue: "Sign in to continue",
  emailLabel: "Email",
  passwordLabel: "Password",
  confirmPasswordLabel: "Confirm password",
  showPassword: "Show",
  hidePassword: "Hide",
  createAccount: "Create account",
  signIn: "Sign in",
  signingIn: "Signing in…",
  continueWithGoogle: "Continue with Google",
  orDivider: "or",
  alreadyHaveAccount: "Already have an account? Sign in",
  needAnAccount: "Need an account? Sign up",
  needAnAccountInviteOnly:
    "Need an account? Ask the tree owner for an invite link.",
  signupInviteOnlyTitle: "Invite required",
  signupNeedsInviteNotice:
    "To join a family tree you need an invite link from the owner. Open that link to create your account — registering here without an invite will not give you access to anyone else's tree.",
  signupBlockedNoInvite:
    "New accounts are invite-only. Open the invite link you received from the tree owner to create your account. If you don't have one, ask them to send you a new invite.",
  signupViaInviteNotice:
    "You're creating an account to accept an invite. After you confirm your email, you'll join the tree.",
  signupViaInviteTree: "Invite for “{name}” as {role}.",
  signupEmailRateLimited:
    "Too many confirmation emails were sent. Wait about an hour, or continue with Google below (no email needed).",
  signupRequiresInvite: "Signup requires a valid invite link.",
  signupAlreadyRegistered:
    "This email is already registered. Check your inbox/spam, or resend the verification below.",
  signupCheckInbox:
    "Check your inbox (and spam folder) for a confirmation link. Didn't get it? Resend below.",
  signupSuccessTitle: "Account created",
  signupSuccessBody:
    "We sent a confirmation link to {email}. Open that email and click the link to activate your account.",
  signupAlreadyRegisteredTitle: "Account already exists",
  signupResendSent:
    "If that email is still unconfirmed, a new verification link is on its way. Check your inbox and spam folder.",
  signupEnterEmailFirst: "Enter an email first.",
  authLinkMissingToken:
    "This verification link is incomplete. Request a new confirmation email and try again.",
  authEmailCooldown:
    "Please wait {seconds} seconds before requesting another email.",
  loginTooManyAttempts: "Too many attempts. Wait a minute.",
  signupConfirmPasswordHint: "Re-enter the same password to confirm.",
  signupPasswordTooShort: "Password must be at least 12 characters.",
  creatingAccount: "Creating account…",
  resendVerificationPrompt:
    "Didn't receive the verification email for {email}?",
  resendVerificationButton: "Resend verification email",
  backToSignIn: "Back to sign in",

  // PersonDrawer — header
  unnamed: "(unnamed)",
  treeErrorTitle: "Something went wrong",
  treeErrorBody:
    "The page hit an unexpected error. Your last save may still have succeeded — try again.",
  treeErrorRetry: "Try again",
  genderLabel: "Gender",
  genderMale: "Male",
  genderFemale: "Female",
  genderUnknown: "Unknown",

  // PersonDrawer — read view labels
  fullName: "Full name",
  firstName: "First",
  middleName: "Middle",
  surname: "Surname",
  nameSyncHint:
    "The full name differs from the name fields below, so they are not kept in sync automatically.",
  nickname: "Nickname",
  birth: "Birth",
  birthPlace: "Birth place",
  death: "Death",
  deathPlace: "Death place",
  marriedAbbr: "m.",
  timelineSection: "Life events",
  eventBaptism: "Baptism",
  eventBurial: "Burial",
  eventCremation: "Cremation",
  eventProfession: "Profession",
  eventResidence: "Residence",
  eventMarriageBanns: "Marriage banns",
  eventChurchWedding: "Church wedding",
  eventDivorce: "Divorce",
  eventWitnessBaptism: "Baptism witness",
  eventMarriageWitness: "Marriage witness",
  eventStillborn: "Stillborn",
  eventDeathCircumstance: "Circumstances of death",
  eventAlias: "Alias",
  eventOrigin: "Origin",
  eventOther: "Event",
  eventPartnerLabel: "With",
  buriedLabel: "Buried",
  crematedLabel: "Cremated",
  burialKindLabel: "Buried or cremated",
  primaryBadge: "primary",
  // Life events — edit / add / delete affordances
  editEventTitle: "Edit event",
  deleteEventTitle: "Delete event",
  addEvent: "+ Add event",
  eventKindLabel: "Kind",
  eventDateStart: "Date",
  eventDateEnd: "End date",
  eventPlaceLabel: "Place",
  eventProfessionLabel: "Profession",
  eventResidenceLabel: "Residence",
  eventAreaLabel: "Area / street",
  eventHouseNumberLabel: "House number",
  eventSpecificationLabel: "Specification",
  eventAgeLabel: "Age at event",
  eventIsPrimaryLabel: "Primary event for this person",
  eventInfoLabel: "Notes",
  confirmDeleteEvent: "Delete this event?",
  // Medical conditions — drawer section
  medicalSection: "Medical conditions",
  addCondition: "+ Add condition",
  editConditionTitle: "Edit condition",
  deleteConditionTitle: "Delete condition",
  confirmDeleteCondition: "Delete this condition?",
  conditionCategoryLabel: "Category",
  conditionNameLabel: "Condition",
  conditionOnsetDateLabel: "Onset date",
  conditionOnsetAgeLabel: "Onset age",
  viewHealthReport: "View ancestor health report",
  medicalLoadFailed: "Couldn't load medical conditions.",
  retryLoad: "Try again",
  // Per-condition document attachments. Only owners and admins ever see
  // any of these strings.
  medDocsHeading: "Documents",
  medDocUpload: "Attach document",
  medDocTitleLabel: "Title",
  medDocOpen: "Open document",
  medDocDelete: "Delete document",
  medDocDeleteConfirm: "Delete?",
  medDocConditionHasDocuments:
    "This condition has documents attached. An admin has to remove them first.",
  medDocConditionHasDocumentsOwner:
    "Remove the attached documents before deleting this condition.",
  medDocActionFailed:
    "That didn't go through. Check your connection and try again.",
  medCatCardiovascular: "Cardiovascular",
  medCatCancer: "Cancer",
  medCatMetabolic: "Diabetes & metabolic",
  medCatNeurological: "Neurological",
  medCatMentalHealth: "Mental health",
  medCatAutoimmune: "Autoimmune",
  medCatRespiratory: "Respiratory",
  medCatGenetic: "Genetic",
  medCatOther: "Other",
  // Photo gallery — drawer section
  photosSection: "Photos",
  addGalleryPhoto: "+ Add photo",
  photosLoadFailed: "Couldn't load photos.",
  photoCaptionLabel: "Caption",
  photoCaptionPlaceholder: "e.g. Wedding day, 1952",
  photoDateTakenLabel: "When",
  photoDateTakenPlaceholder: "e.g. summer 1952",
  editPhotoTitle: "Edit photo",
  deletePhotoTitle: "Delete photo",
  confirmDeletePhoto: "Delete this photo?",
  photoMoveUp: "Move earlier",
  photoMoveDown: "Move later",
  photoOpen: "Open photo",
  photoPrevious: "Previous photo",
  photoNext: "Next photo",
  photoClose: "Close",
  photoUploadFailed:
    "Couldn't upload that photo. Check your connection and try again.",
  photoActionFailed:
    "That didn't go through. Check your connection and try again.",
  loading: "Loading…",
  status: "Status",
  familyStory: "Family story",
  storyHelp: "Tell their life story in readable paragraphs. Keep citations, uncertain readings and research details in Research & sources.",
  researchNotes: "Research notes",
  notes: "Notes",
  statusLiving: "Living",
  statusDeceased: "Deceased",
  statusUnknown: "Unknown",
  placeholderNotice:
    "Flagged as N.N. placeholder — hidden from the visual tree.",
  personHiddenBadge: "Hidden from other members of this tree.",
  edit: "Edit",

  // PersonDrawer — edit form
  updating: "Updating…",
  update: "Update",
  undoChanges: "Undo changes",
  unsavedChanges: "Unsaved changes",
  changesSaved: "Saved",
  // Guard shown when leaving edit mode with pending changes.
  unsavedLeaveTitle: "You have unsaved changes",
  unsavedLeaveHelp: "Save them first, or close the editor and lose them.",
  keepEditing: "Keep editing",
  discardAndClose: "Close without saving",
  // Avatar controls
  addPhoto: "Add photo",
  changePhoto: "Change photo",
  removePhoto: "Remove",
  uploadingPhoto: "Uploading…",
  profilePhotoFullView: "Profile photo",
  openProfilePhoto: "View full profile photo",
  cropPhotoTitle: "Choose the crop",
  cropPhotoHelp: "Drag the photo to position it. Use zoom to get the framing right.",
  cropPhotoZoom: "Zoom",
  cropPhotoFailed: "Couldn't crop this photo. Try a different image.",
  processingPhoto: "Preparing…",
  usePhoto: "Use photo",
  genderMaleOption: "Male",
  genderFemaleOption: "Female",
  genderUnknownOption: "Unknown / non-binary",
  datePlaceholder: "e.g. 1823 or 12-03-1823",
  statusUnknownOption: "Unknown",
  statusLivingOption: "Living",
  statusDeceasedOption: "Deceased",
  placeholderCheckbox: "Placeholder (N.N.) — hidden from the visual tree",
  hidePersonCheckbox: "Hide this person from the tree",
  hidePersonHelp:
    "Data is kept. Only owners and admins with “Show hidden” enabled will still see this person.",
  hideFamilyTitle: "Hide this person's whole family",
  hideFamilyHelp:
    "Walks up through their parents and hides everyone on that side — siblings, grandparents, cousins, and their partners and descendants. This person's own children and partners are kept.",
  hideFamilyButton: "Hide their family…",
  hideFamilyModalTitle: "Hide family",
  hideFamilyEmpty:
    "No one to hide — this person has no family on record (or everyone on their side is already hidden).",
  hideFamilyConfirm:
    "The following {count} persons will be hidden. Double-check the list — this sweeps up anyone reachable through their parents' side.",
  hideFamilyAndMore: "…and {count} more",
  hideFamilyConfirmButton: "Hide {count} persons",
  deleteThisPerson: "Delete this person",
  permanentlyDelete: "Permanently delete {name}?",
  deleteWarning:
    "Their edges in the tree are removed (links to their parents, partner, and children). The connected people themselves are kept. Relatives whose only link was this person may become unreachable — find them via search and reconnect if needed. This cannot be undone.",
  yesDelete: "Yes, delete",
  typeNameToConfirm: "Type “{name}” to confirm:",
  deleting: "Deleting…",
  updatedAt: "updated {datetime} UTC",

  // PersonDrawer — relations section
  personSection: "Person",
  relationsSection: "Relations",
  done: "Done",
  parentsLabel: "Parents",
  partnersLabel: "Partners",
  childrenLabel: "Children ({count})",
  noRelations: "None",
  addParent: "Add parent…",
  addPartner: "Add partner…",
  addChild: "Add child…",
  nameSection: "Name",
  privacySection: "Privacy",
  divorcedAbbr: "div.",
  divorcedLabel: "Divorced",
  endedAbbr: "ended",
  markDivorced: "Mark as divorced…",
  undoDivorced: "Undo divorce",
  divorceYearOptional: "Year of divorce (optional)",
  // Read-view labels: the editor's "(optional)" wording is a hint for
  // someone typing, not a label for someone reading.
  divorceDateLabel: "Date of divorce",
  divorcePlaceLabel: "Place of divorce",
  endDateLabel: "Ended on",
  endPlaceLabel: "Ended at",
  divorceDateOptional: "Date of divorce (optional)",
  divorcePlaceOptional: "Place of divorce (optional)",
  editRelation: "Edit relationship…",
  relStatusLabel: "Status",
  relStatusActive: "Still together",
  // Only a marriage can be "divorced" — see isMarriageType. Everything
  // else (partnership, cohabiting, LAT) simply ended.
  relStatusDivorced: "Divorced",
  relStatusEnded: "Ended",
  marriageDateLabel: "Date of marriage",
  marriagePlaceLabel: "Place of marriage",
  // Relationship types — mirrors the partner_relationship_type enum
  // (migration 0043) and PARTNER_RELATIONSHIP_TYPE_ENUM in
  // lib/validation/schemas.ts. All three must stay in lockstep.
  relTypeLabel: "Type of relationship",
  relTypeMarried: "Married",
  relTypeChurchMarried: "Married in church",
  relTypeBetrothed: "Betrothed",
  relTypePartnership: "Partnership",
  relTypeLivingTogether: "Living together",
  relTypeLat: "Living apart together",
  relTypeExtramarital: "Extramarital relationship",
  relTypeOther: "Other",
  // Inline abbreviations shown next to a partner's name.
  relAbbrChurchMarried: "m. (church)",
  relAbbrBetrothed: "eng.",
  relAbbrPartnership: "rel.",
  relAbbrLivingTogether: "coh.",
  relAbbrLat: "LAT",
  relAbbrExtramarital: "extramar.",
  secondParentQuestion: "Is {name} also a parent of {child}?",
  secondParentPick: "Who is the other parent of {child}?",
  yes: "Yes",
  no: "No",
  noneOfThese: "None of these",

  // PersonPicker
  typeAName: "Type a name…",
  noMatchCreate: "No match — create new",
  genderForNew: "Gender for new person",
  createNew: '+ Create "{name}"',

  // FamilyTreeViewer — sidebar
  focused: "Focused",
  noFocused: "(none)",
  bornAbbr: "b.",
  diedAbbr: "d.",
  search: "Search",
  searchPlaceholder: "name…",
  ancestorsLabel: "Ancestors ({count})",
  ancestorsTooltip:
    "How many generations of parents, grandparents, great-grandparents… to draw above the focused person. Higher = bigger view, more cards.",
  descendantsLabel: "Descendants ({count})",
  descendantsTooltip:
    "How many generations of children, grandchildren, great-grandchildren… to draw below the focused person.",
  highlightLineage: "Highlight lineage",
  showHiddenPersons: "Show hidden persons",
  centerOn: "Center on {name}",
  fitAll: "Fit all",
  zoomIn: "Zoom in (+)",
  zoomOut: "Zoom out (−)",
  nodeCount: "{count} of {total} persons shown",

  // FamilyTreeViewer — canvas
  noNodesFound: "No ancestors or descendants found for this person.",
  showDetails: "Show details",
  // Backlinks — the "Back to …" pill over the canvas. "backTo" is the
  // quiet prefix in front of the name; the {name} variants are the
  // tooltip and screen-reader text.
  backTo: "Back to",
  backToPerson: "Back to {name}",
  visitTrailTitle: "Recently viewed",
  visitTrailOpen: "Show recently viewed persons",
  zoomHint: "Fit all (0) · Reset zoom (1) · Zoom (+/−)",
  loadingTree: "Loading tree…",
  computingLayout: "Computing layout…",

  // Tree viewer — toolbar. Customer-facing wording: no engine versions,
  // no render timings, no "nodes/edges" jargon. The technical readout
  // lives behind ?diag=1 and stays untranslated on purpose.
  moreInfoAbout: "More information about {label}",
  toolbarSearchPlaceholder: "Search for a person…",
  // Shown as the input's tooltip. Says what the box can do that a user
  // would otherwise never try — the year, above all, because nobody
  // types a date into a search box that has always ignored them.
  searchHelp:
    "Search by name — spelling differences and typos are forgiven. Add a year to narrow it down: “Jan Jansen 1890”.",
  searchNoResults: "Nobody found. Try fewer words, or leave out the year.",
  toolbarViewLabel: "View",
  toolbarViewClose: "Close family",
  toolbarViewCloseDesc:
    "The person in view together with their parents, grandparents and further ancestors, their children and grandchildren, and their brothers, sisters and partners. The clearest overview for most families.",
  toolbarViewExtended: "Extended family",
  toolbarViewExtendedDesc:
    "Everyone connected by blood — including cousins, aunts and uncles — plus the partners they have children with.",
  toolbarViewDirect: "Direct line only",
  toolbarViewDirectDesc:
    "Only the straight line: every ancestor above and every descendant below. Without brothers, sisters, partners or relatives by marriage.",
  toolbarViewBranch: "This branch (descendants)",
  toolbarViewBranchDesc:
    "The person in view with their partner, their children and grandchildren, and the partners of those children. Nothing above them: one family line on its own, the way you would put it on paper for that part of the family.",
  toolbarViewEveryone: "Everyone in the tree",
  toolbarViewEveryoneDesc:
    "All persons in this family tree, including branches that are not connected to the person in view. Takes longest to draw on large trees.",
  toolbarAncestors: "Ancestors",
  toolbarAncestorsTip:
    "How many generations of parents, grandparents and further back are shown above the person in view.",
  toolbarDescendants: "Descendants",
  toolbarDescendantsTip:
    "How many generations of children and grandchildren are shown below the person in view.",
  toolbarGenerationsFixed:
    "This view always shows every generation, so these settings have no effect here.",
  toolbarShowHidden: "Hidden persons",
  toolbarShowHiddenTip:
    "Visible to owners and administrators only. Also shows persons that are hidden from other members; those appear faded.",
  toolbarInView: "In view",
  toolbarPersonsShown: "{count} persons",
  toolbarGenerationsShown: "{count} generations",
  personEditContextFailed: "Could not load the editing context. Your page is still available; try Edit again.",
  personSharePage: "Share person page",
  personShareAccess: "Only signed-in members of this tree can open this link. Sharing does not grant access or change privacy settings. Ask the tree owner for an invitation if needed.",
  personShareLink: "Page link",
  personCopyLink: "Copy link",
  personShareVia: "Share via…",
  personShareFallback: "Sharing was unavailable. Select the link above and copy it manually.",
  personOpenFullPage: "Open full page",
  personBackToTree: "Back to tree",
  centerTreeOnPerson: "Center tree on this person",
  toolbarCenter: "Center",
  toolbarCenterTitle:
    "Move the view back to the person in view, without changing the zoom",
  toolbarFit: "Fit to screen",
  toolbarFitTitle:
    "Zoom out until the whole tree is in view. In the larger views the tree is too wide for that, so it centres on the person in view instead",
  zoomResetTitle: "Back to actual size (100%)",
  toolbarHint:
    "Drag to move · scroll or pinch to zoom · click a line to highlight that family",
  treeEmptyView: "No persons in view here",
  treeEmptyViewAction: "Go to nearest family",

  // Print / PDF. This is the one page in the app that leaves it: a sheet
  // of paper or a PDF attached to an email. The wording assumes the
  // reader has never seen the app and never will.
  toolbarPrint: "Print / PDF",
  printTitleBranch: "Descendants of {name}",
  printTitleCouple: "Descendants of {name} and {partner}",
  printTitleFamily: "Family of {name}",
  printGeneratedOn: "Printed on {date}",
  printSummary: "{persons} persons · {generations} generations",
  printButton: "Print",
  printTip: "Tip: switch “Headers and footers” off in the print dialog.",
  printDownloadPdf: "Download PDF",
  printDownloadPdfBusy: "Preparing PDF…",
  printDownloadPdfError:
    "The PDF could not be created. Use Print and choose “Save as PDF”.",
  printBackToTree: "Back to the tree",
  printPaperLabel: "Paper",
  printPaperA4: "A4 sheets",
  printPaperA4Sub: "For home printers",
  printPaperSheet: "One large sheet",
  printPaperSheetSub: "For email or a print shop",
  printSheetOf: "Sheet {n} of {total}",
  printSheetOfGrid: "Sheet {n} of {total} · row {row}, column {col}",
  printSheetCount: "{count} sheets",
  printSheetCountCover: "{count} sheets + cover sheet",
  printOnePage: "One page",
  printOnePageCover: "1 sheet + cover sheet",
  printCoverLabel: "Cover sheet",
  printCoverHint:
    "This chart continues across {count} sheets. Lay them out as shown; grey cells are empty and not printed.",
  printTooLargeTitle: "This view is too large to print",
  printTooLargeBody:
    "{count} persons would not fit on a readable page. Choose a smaller view — “This branch (descendants)” or “Close family” — or fewer generations, and print again.",
  printEmpty: "There is nobody to show here.",
  printAttribution: "Made with {app}",

  // Shared branch links. Every one of these is read by someone deciding
  // whether to send family data to a person outside the tree, so they
  // say what happens rather than what the feature is called.
  shareBranchButton: "Share this branch",
  shareBranchTitle: "A link to this branch",
  shareBranchIntro:
    "Send this link to the family in this branch. They see only the persons shown here, they do not need an account, and the page stays up to date: whatever you add later, they will see.",
  shareBranchWarning:
    "Anyone who has the link can view this branch, so send it to family only. Hidden persons are never shown. You can withdraw a link at any time on the members page.",
  shareBranchCreate: "Create link",
  shareBranchCreating: "Creating…",
  shareBranchFailed: "The link could not be created. Try again in a moment.",
  shareBranchCopy: "Copy",
  shareBranchCopied: "Copied",
  shareBranchOpen: "Open",
  shareBranchClose: "Close",
  shareBranchRevoke: "Withdraw",
  shareBranchRevokeConfirm:
    "Withdraw this link? Anyone who still has it will no longer be able to open the page.",
  shareBranchListTitle: "Shared branches",
  shareBranchListEmpty: "No branch has been shared yet.",
  shareBranchListIntro:
    "Read-only links to one branch of this tree. Whoever has such a link sees that branch and nothing else, without an account.",
  shareBranchRootColumn: "Branch",
  shareBranchCreatedColumn: "Created",
  toolbarShare: "Share",
  shareDialogTitle: "Share this family tree",
  shareAccessTypeLink: "Link (no account needed)",
  shareAccessTypeMember: "Member (with account)",
  shareStartPersonLabel: "Where the link opens",
  shareBranchRootLabel: "Whose branch",
  shareBranchChangeRoot: "Choose someone else",
  shareBranchDepthLabel: "Generations of descendants",
  shareBranchPreviewInTree: "Show this branch in the tree first",
  shareBranchPrintLimitNote:
    "More than {max} persons: the shared page works, but its print version will not be available.",
  shareBranchRowDepth: "{count} generations",
  shareBranchPersonsLoading: "Loading persons…",
  shareBranchPersonsLoadFailed: "Could not load the persons list. Try again.",
  sharePageLiveNote:
    "This page always shows the most recent version of this family tree. You do not need an account; you are not able to make changes.",
  sharingGroupTitle: "Sharing",
  shareShowNotesLabel: "Show notes",
  shareShowNotesHint:
    "Notes may contain private remarks about living people. Off by default.",
  shareShowPhotosLabel: "Show photos",
  shareEmailLabel: "Email address",
  shareEmailPlaceholder: "name@example.com",
  shareEmailSend: "Send by email",
  shareEmailSending: "Sending…",
  shareEmailSentOk: "Emailed.",
  shareEmailFailed: "Could not send the email. The link above is still copyable.",
  inviteSendByEmailLabel: "Also send this link by email",
  shareRowScope: "Scope: {scope}",
  shareRowNotesOn: "Notes on",
  shareRowPhotosOff: "Photos off",

  // Per-link controls: password, expiry, hide-living-details, year-only
  // dates. Read by the manager creating the link (group labels, toggle
  // hints) and by the anonymous visitor locked out of it (unlock copy).
  shareGroupWho: "Who can see it",
  shareGroupWhat: "What they see",
  shareGroupProtection: "Protection",
  shareHideLivingLabel: "Hide details of living people",
  shareHideLivingHint:
    "Living people still appear by name, but their birth date, place, and photo are hidden.",
  shareYearOnlyLabel: "Show years only",
  shareYearOnlyHint: "Dates are shown as a bare year, never the full day and month.",
  sharePasswordLabel: "Password (optional)",
  sharePasswordHint: "Anyone with the link also needs this password to open it.",
  sharePasswordTooShort: "Use at least 4 characters.",
  sharePasswordNotEmailed:
    "The password is not included in the email — share it separately.",
  shareExpiryLabel: "Link expires",
  shareExpiryNever: "Never",
  shareExpiry1w: "In 1 week",
  shareExpiry1m: "In 1 month",
  shareExpiry1y: "In 1 year",
  shareCreatedTitle: "Link created",
  shareCreateAnother: "Create another link",
  shareQrLabel: "Scan to open on a phone",
  shareRowPassword: "Password",
  shareRowExpires: "Expires {date}",
  shareRowExpired: "Expired",
  shareRowHideLiving: "Living hidden",
  shareRowYearOnly: "Years only",
  shareBranchRowGensUp: "{count} generations up",

  // Dead / withdrawn share links. Read by an anonymous visitor with no
  // account and no support relationship with this app — no jargon, no
  // technical detail, just what happened and what to do next.
  shareGoneTitle: "This link isn't working",
  shareGoneBody:
    "This link no longer shows anything — the family member it was about may have been removed.",
  shareGoneRevokedBody: "This link has been withdrawn by the family.",
  shareGoneExpiredBody: "This link has expired.",
  shareGoneInvalidBody: "This link doesn't exist.",
  shareGoneAskFamily: "Ask your family for a new link.",
  shareErrorBody: "Something went wrong loading this page. Try again in a moment.",

  // A locked (password-protected) share link.
  shareUnlockTitle: "This link is password-protected",
  shareUnlockBody: "Enter the password you were given to view this page.",
  shareUnlockPasswordLabel: "Password",
  shareUnlockSubmit: "Unlock",
  shareUnlockBusy: "Checking…",
  shareUnlockWrong: "That password isn't right. Try again.",
  shareUnlockRateLimited: "Too many attempts. Wait a minute and try again.",
  shareUnlockFailed: "Something went wrong. Try again in a moment.",

  // Share / invite emails. Sent from a server action, not the Supabase
  // auth webhook, so the copy lives here rather than in emails/copy.ts.
  shareEmailSubject: "A family tree link for you — {treeName}",
  shareEmailIntro:
    "Someone in your family has shared part of the “{treeName}” family tree with you. Open the link below — you don't need an account, and you can't make changes.",
  shareEmailCta: "View the family tree",
  inviteEmailSubject: "You've been invited to “{treeName}”",
  inviteEmailIntro:
    "You've been invited to join the “{treeName}” family tree as {role}. Open the link below to accept.",
  inviteEmailExpiryNote: "This invite link expires in {hours} hours.",
  inviteEmailPinnedNote: "It only works when you sign in with {email}.",
  inviteEmailCta: "Accept the invite",
  emailFooterAutomated:
    "This is an automated message from {appName}. If you weren't expecting it, you can ignore it.",

  // Ancestor health report
  healthReportTitle: "Ancestor health report",
  healthReportFor: "For {name}",
  healthReportIntro:
    "Conditions family members have recorded for {name}'s direct ancestors, grouped by category.",
  healthChangePerson: "Change person…",
  lineMaternal: "Maternal line",
  linePaternal: "Paternal line",
  lineBoth: "Both lines",
  lineUnknownSide: "Side unknown",
  generationSelf: "Self",
  generationParents: "Parents",
  generationGrandparents: "Grandparents",
  generationN: "Generation {n}",
  healthOccurrenceCount: "{count} occurrence(s)",
  healthNoConditions: "No conditions recorded for this person's ancestors yet.",
  healthLoadFailed:
    "Couldn't load the health report. Reload the page to try again.",
  healthReportDisclaimer:
    "Based on what family members have reported here — this is not medical advice. Always consult a healthcare professional.",

  // Change history
  navChanges: "History",
  changesTitle: "Change history",
  changesIntro:
    "Everything members have added, edited or removed in this tree.",
  changesEmpty: "No changes recorded yet. Edits from now on will show up here.",
  changesEmptyPerson: "No recorded changes for this person yet.",
  changesNoOlder:
    "You've reached the beginning of this tree's recorded history.",
  changesForPerson: "History of {name}",
  changesShowAll: "← All changes",
  changesOlder: "Older changes",
  changesLoadFailed:
    "Couldn't load the change history. Reload the page to try again.",
  changesYou: "You",
  changesSomeone: "A member",
  changesFormerMember: "A former member",
  viewPersonHistory: "View change history",
  // Sentences. {actor} / {person} / {related} are substituted with
  // links and bold names, so keep the tokens intact and let each
  // language put them where its grammar wants them.
  changesPersonInsert: "{actor} added {person}",
  changesPersonUpdate: "{actor} updated {person}",
  changesPersonDelete: "{actor} deleted {person}",
  changesRelationInsert: "{actor} linked {person} and {related}",
  changesRelationUpdate:
    "{actor} updated the relationship between {person} and {related}",
  changesRelationDelete: "{actor} unlinked {person} and {related}",
  // person1 is the child on a parent_child edge, so these read in the
  // opposite order to the partner sentences above. Kept as separate
  // strings rather than swapping the tokens, because "made X a parent
  // of Y" is a different sentence, not a reordered one.
  changesParentInsert: "{actor} made {related} a parent of {person}",
  changesParentUpdate: "{actor} changed who {person}'s parent is",
  changesParentDelete: "{actor} removed {related} as a parent of {person}",
  // The kind goes in parentheses so the article never has to agree with
  // it — "a alias event" and "a event event" were both reachable when
  // the label was spliced in bare.
  changesEventInsert: "{actor} added a life event ({label}) for {person}",
  changesEventUpdate: "{actor} edited a life event ({label}) for {person}",
  changesEventDelete: "{actor} removed a life event ({label}) for {person}",
  changesEventInsertPlain: "{actor} added a life event for {person}",
  changesEventUpdatePlain: "{actor} edited a life event for {person}",
  changesEventDeletePlain: "{actor} removed a life event for {person}",
  changesMedicalAdded: "{actor} added a medical record for {person}",
  changesMedicalUpdated: "{actor} updated medical information for {person}",
  changesMedicalRemoved: "{actor} removed a medical record for {person}",
  changesMedDocAdded: "{actor} attached a medical document for {person}",
  changesMedDocUpdated: "{actor} edited a medical document for {person}",
  changesMedDocRemoved: "{actor} removed a medical document for {person}",
  changesPhotoInsert: "{actor} added a photo of {person}",
  changesPhotoUpdate: "{actor} edited a photo of {person}",
  changesPhotoDelete: "{actor} removed a photo of {person}",
  changesImported: "{actor} imported this tree",
  changesGeneric: "{actor} made a change",
  // Vondsten decisions. The em dash before {label} (rather than
  // parentheses, like the life-event sentences use) is because the
  // label itself already carries its own parenthetical archive name —
  // "Geboorte, 's-Gravenhage (AlleFriezen)" — and nesting parens would
  // read worse than the dash does.
  changesHintAccepted: "{actor} accepted an archive find for {person} — {label}",
  changesHintAcceptedPlain: "{actor} accepted an archive find for {person}",
  changesHintDismissed: "{actor} dismissed an archive find for {person} — {label}",
  changesHintDismissedPlain: "{actor} dismissed an archive find for {person}",
  changesHintRestored: "{actor} restored an archive find for {person} — {label}",
  changesHintRestoredPlain: "{actor} restored an archive find for {person}",
  changesHintViewRecord: "View the record",
  changesImportSummary: "{persons} people · {relations} relations",
  changesNotesEdited: "edited",
  // Spoken in place of the "→" glyph, which is aria-hidden.
  changesChangedTo: "changed to",
  changesMedicalRedacted:
    "The details of medical records are deliberately kept out of the history.",
  changesDeletedRestoreHint: "Find it in the trash",
  changesDeletedRestored: "Restored to the tree",
  changesDeletedPermanently: "Permanently deleted — not in the trash",
  changesToday: "Today",
  changesYesterday: "Yesterday",
  // Undo. Deliberately "put back" rather than "revert": the audience is
  // a family, not a team of engineers, and the feed is the only place
  // most of them will ever meet the word.
  changesRevert: "Undo this change",
  changesRevertConfirm: "Put the earlier values back?",
  changesRevertCancel: "Cancel",
  changesRevertPending: "Undoing…",
  changesRevertFailed: "Couldn't undo this change. Try again.",
  changesRevertConflict:
    "Someone has edited these fields again since. Reload the history and undo the newest change first.",
  changesRevertForbidden: "You don't have permission to undo this change.",
  changesRevertNoEffect:
    "This one can't be undone on its own: a death date always means deceased, so the status won't change while the date is there. Remove the death date first.",
  changesRevertAlready: "This change has already been undone.",
  changesRevertPersonGone:
    "This person has since been deleted. Restore them from the trash first.",
  changesRevertTooFast:
    "That's a lot of undoing at once. Wait a minute and try again.",
  changesRevertDone: "Undone.",
  changesRevertPartialNote:
    "Notes and photos aren't stored in the history, so those stay as they are.",

  // ── History filters & search (0073) ──
  changesSearchLabel: "Search history",
  changesSearchPlaceholder: "Search by name, member or label…",
  changesSearchClear: "Clear search",
  changesCategoryLabel: "Filter by type",
  changesCatAll: "All",
  changesCatPersons: "People",
  changesCatRelations: "Relationships",
  changesCatPhotos: "Photos",
  changesCatFinds: "Finds",
  changesCatMedical: "Medical",
  changesCatImports: "Imports",
  changesActorLabel: "Member",
  changesActorAll: "Everyone",
  changesRangeLabel: "Period",
  changesRangeAll: "All time",
  changesRange24h: "Last 24 hours",
  changesRange7d: "Last 7 days",
  changesRange30d: "Last 30 days",
  changesRange1y: "Last 12 months",
  changesClearFilters: "Clear filters",
  changesShownCount: "{count} changes",
  changesShownCountMore: "{count}+ changes",
  changesNoResults: "No changes match these filters.",
  changesOnlyPerson: "Only {name}",
  changesOnlyActor: "Only edits by {name}",
  changesStatTotal: "Changes",
  changesStatContributors: "Contributors",
  changesStatLastActivity: "Last activity",

  // ── Member profiles (0075) ──
  navPeople: "People",
  profileYou: "You",
  profileYouTag: "(you)",
  profileMemberSince: "Member since {date}",
  profileSetNameHint: "Other members see you as “A member” until you set a name.",
  profileSetNameLink: "Set your name",
  profileActivityTitle: "Activity",
  profileActivityCount: "{count} changes in this period",
  profileActivityCountOne: "1 change in this period",
  profileActivityAria: "{count} changes across {days} active days",
  profileActivityDay: "{count} changes on {date}",
  profileActivityDayOne: "1 change on {date}",
  profileActivityLess: "Less",
  profileActivityMore: "More",
  profileRecentTitle: "Recent activity",
  profileSeeAllActivity: "See all in history",
  profileNoActivity: "Nothing recorded here yet.",
  profileRosterTitle: "People in this tree",
  profileRosterIntro:
    "Everyone with access to this family tree. Select someone to see what they have worked on.",
  profileEditButton: "Edit profile",
  profileStatsContributions: "Contributions",
  profileStatsActiveDays: "Active days",
  profileStatsBusiest: "Best day",
  profileIsPerson: "{member} is {person} in this tree",
  profileLinkPersonButton: "Link my person",
  profileLinkPersonChange: "Change",
  profileLinkPersonRemove: "Remove link",
  profileLinkPersonTaken: "That person is already linked to another member.",
  profileLinkPersonInvalid: "That person could not be found in this tree.",
  profileLinkPersonFailed: "Couldn't save that. Try again.",
  changesBurstShow: "Show {count} earlier edits",
  changesBurstHide: "Hide earlier edits",

  // ── Change digest email ──
  // Rendered on a cron with no browser and no cookie, so every string
  // here is resolved from profiles.locale rather than the UI language.
  digestSubject: "{tree}: {count} changes",
  digestSubjectSingle: "{tree}: one change",
  digestHeadline: "What's new in {tree}",
  digestIntro: "Here's what your family changed since the last summary.",
  digestCounts: "{added} added · {edited} edited · {removed} removed",
  digestActors: "Most active: {names}",
  digestMore: "…and {count} more changes",
  digestMoreSingle: "…and one more change",
  // Several separate changes that read as the same sentence — three
  // parent links between the same two people, say — are one line with
  // this after it, rather than the same line three times.
  digestRepeat: "({count}×)",
  // Added and gone again before anyone read about it. Said quietly, and
  // counted as neither an addition nor a removal, because the tree looks
  // exactly as it did before.
  digestChurn: "{person} was briefly added and removed again",
  // The summary at the top is written by a model; the list under it is
  // the actual record. Labelled "summarized", not "written", because
  // that is the whole difference from the story email.
  digestAiLabel: "Summarized by AI",
  digestAiDisclaimer:
    "This summary was written by an AI model from the changes listed below. It can misread what happened — the list itself, and the tree, are the record.",
  digestAiPreheader: "What changed in your family tree, summarized by AI.",
  digestCta: "Open the full history",
  digestHintsLineSingle: "Vondsten found 1 new record this week.",
  digestHintsLine: "Vondsten found {count} new records this week.",
  digestHintsCta: "Review them",
  digestUnsubscribe: "Turn these emails off",
  digestFooter:
    "You're getting this because you're a member of {tree}. Sent only when something changed.",
  digestUnsubConfirmTitle: "Turn off the change summary?",
  digestUnsubConfirmBody:
    "You'll stop getting the summary of changes. Everything else about your account stays as it is.",
  digestUnsubConfirmButton: "Yes, turn it off",
  digestUnsubTitle: "Change summary turned off",
  digestUnsubBody:
    "You won't get the change summary any more. You can turn it back on from your account settings whenever you like.",
  digestUnsubInvalidTitle: "That link didn't work",
  digestUnsubInvalidBody:
    "The unsubscribe link is incomplete or has been altered. Open your account settings to change the setting there instead.",
  accountWeeklyEmailsTitle: "Email updates",
  accountDigestTitle: "Change summary",
  accountDigestLabel: "Email me a summary of changes",
  accountDigestHint:
    "One email per tree, as often as that tree sends them, and only when something actually changed.",
  accountDigestFailed: "Couldn't save that. Try again.",
  accountStoryLabel: "Email me stories about ancestors",
  accountStoryHint:
    "One short piece per tree, written by AI from what the tree records. Only about people who have died.",
  accountStoryFailed: "Couldn't save that. Try again.",

  // ── AI story email ──
  // Same constraint as the digest: rendered on a cron with no browser
  // and no cookie, so every string resolves from profiles.locale.
  storySubject: "{tree}: {title}",
  storyPreheader: "A story from your family tree, written by AI.",
  storyKicker: "A story from your tree",
  storyAbout: "About {name}",
  storyCta: "Open the family tree",
  storyUnsubscribe: "Stop sending me these stories",
  storyFooter:
    "You're getting this because you're a member of {tree}. One story at a time, written from the records in the tree itself.",
  storyAiLabel: "Written by AI",
  storyDisclaimer:
    "This story was generated by an AI model from the records in this family tree. It can get details wrong, or suggest connections nobody recorded — the tree itself is the source, not this email.",
  storyUnsubConfirmTitle: "Stop the ancestor stories?",
  storyUnsubConfirmBody:
    "You'll stop getting the stories about ancestors. Your summary of changes, and everything else about your account, stays as it is.",
  storyUnsubConfirmButton: "Yes, stop them",
  storyUnsubTitle: "Ancestor stories turned off",
  storyUnsubBody:
    "You won't get the stories any more. You can turn them back on from your account settings whenever you like.",

  // ── Ask AI panel ──
  aiPanelTitle: "Ask AI",
  aiClose: "Close the AI panel",
  aiIntro:
    "Ask about anyone in this tree — how two people are related, who came from where, what a family was doing in a given decade. Answers come from the tree itself, so try one of these:",
  aiExampleOne: "How am I related to the oldest person in this tree?",
  aiExampleTwo: "Who was born in Winterswijk?",
  aiExampleThree: "What do we know about my great-grandmother?",
  aiViewerNotice:
    "Your access to this tree is read-only, so the assistant can look things up but can't propose changes.",
  aiInputPlaceholder: "Ask a question about this family…",
  aiSend: "Ask",
  aiThinking: "Reading the tree…",
  aiThinkingShort: "…",
  aiDisclaimer: "AI can be wrong. Check anything that matters.",
  aiOpenRecords: "Records",
  aiModeMenuLabel: "Working mode",
  aiModeSessionNote:
    "Your working mode for record review — chat suggestions always ask first.",
  aiTreeSettingsSummary: "Settings for the whole tree",
  aiProposalTitle: "Proposed change",
  aiConfirm: "Confirm",
  aiDismiss: "Not this one",
  aiApplied: "Saved. You can undo it from the history.",
  aiDismissed: "Dismissed — nothing was changed.",
  aiFailed: "That didn't work. Try again in a moment.",
  aiRefusal:
    "The assistant declined to answer that one. Try asking it a different way.",
  aiRateLimited:
    "That's a lot of questions at once. Wait a minute and try again.",
  aiDailyLimit:
    "You've reached today's limit for the assistant. It resets tomorrow.",
  aiNotConfigured:
    "The assistant isn't set up on this installation yet. Ask the tree's owner.",
  aiForbidden: "You don't have access to this tree.",
  aiSignedOut: "You've been signed out. Reload the page and sign in again.",
  // Relation kinds — mirrors the relation_kind enum (migration 0001).
  relKindPartner: "Partners",
  relKindParentChild: "Parent and child",
  relKindLivesWith: "Living together",
  relKindOther: "Other",
  // Field labels used only by the history feed; every other field
  // reuses the drawer's own caption.
  fieldPlaceholder: "N.N. placeholder",
  fieldPrivacy: "Privacy",
  fieldPhoto: "Photo",
  fieldMarried: "Marriage",
  fieldRelationEnded: "Ended",
  fieldKind: "Type",
  fieldPersonOne: "Person",
  fieldPersonTwo: "Linked to",
  fieldLinkedPerson: "Person",
  fieldLinkedRelation: "Linked relationship",

  // ── Records: scans, external searches, AI settings ──
  navPhotos: "Photos",
  photosMine: "My photos",
  photosPortraits: "3D portraits",
  navRecords: "Records",
  navResearch: "Research",
  drawerScanRecord: "Scan a record for this person",
  drawerFindRecords: "Find records for this person",

  recOverlayTitle: "Records",
  recPageTitle: "Records",
  recPageIntro:
    "Photograph a certificate and let the assistant read it, or ask it to look through the Dutch archives for someone who has died. Whatever it finds is a proposal: you decide what goes into the tree, and everything it writes can be undone from the history.",

  // Uploading a scan
  recUploadTitle: "Scan a record",
  recUploadHelp:
    "A birth, marriage or death certificate, a page from a church register, a photograph of a document in an archive. JPEG, PNG or WebP.",
  recChooseFile: "Choose an image",
  recUploading: "Uploading…",
  recExtracting: "Reading the record…",
  recExtractingHint: "This takes a few seconds.",
  recBadType: "That file isn't an image. Use a JPEG, PNG or WebP.",
  recTooLarge:
    "That image is still too big after shrinking. Crop it to the record itself and try again.",
  recExtractFailed: "That didn't work. Try again in a moment.",
  recScanUnreadable: "The scan could not be opened. Try uploading it again.",
  recRefusal:
    "The assistant declined to read that one. If it's an ordinary record, try a clearer photo.",
  recRateLimited:
    "That's a lot of records at once. Wait a minute and try again.",
  recDailyLimit:
    "You've reached today's limit for reading records. It resets tomorrow.",
  recScanAlt: "The scanned record",

  // Searching outside the tree
  recSearchTitle: "Find records about {name}",
  recSearchHelp:
    "The assistant searches the archives you've allowed, judges what comes back, and shows you only what it thinks is the right person. It never searches for anyone who is living.",
  recSearchButton: "Search the archives",
  recSearching: "Searching…",
  recSearchingHint: "It may run several searches before it answers.",
  recNothingFound: "Nothing turned up that was clearly about this person.",
  recLivingPerson:
    "Records are only searched for people recorded as deceased. Nobody living has their name sent to an outside service.",
  recNoProviders:
    "No record services are switched on for this tree. An owner or admin can enable them in the AI settings.",

  // The review panel
  recFoundVia: "Found via {provider}",
  recOpenAtProvider: "Open the original",
  recViewScan: "View the original scan",
  recShowTranscript: "Show the transcript",
  recHideTranscript: "Hide the transcript",
  recModeLabel: "How changes are applied",
  recQueue: "Records to review",
  recNowReviewing: "Now reviewing",
  recHintApplyNote:
    "Applying adds this record's facts to your tree and marks the find as accepted. Putting it aside keeps it in your new finds.",
  recDismissPlan: "Put this record aside",
  recReviewDialogTitle: "Review record",
  recReviewResumeOne: "1 record is waiting in review",
  recReviewResumeMany: "{count} records are waiting in review",
  recReviewResume: "Resume review",
  findsRecordUnavailable: "This record or person is no longer available for review.",
  findsSources: "{count} sources",
  findsRelatedRecords: "Related records",
  findsFactRecorded: "Already recorded",
  findsFactNew: "New information",
  findsFactConflict: "Conflicts with tree",
  recResolveLoading: "Opening the record from the archive…",
  recResolveRetry: "Try again",
  recBackToPerson: "Back to {name}",
  recCreateNew: "Add as a new person",
  recSkip: "Leave this person out",
  recDeceased: "Deceased",
  recConflicts: "The tree already says something different",
  recConflictsHelp:
    "Nothing here is changed unless you tick it. A transcription is one reading of a document, and the tree may hold a better one.",
  recRelations: "Relationships",
  recRelationParent: "{child} is a child of {parent}",
  recRelationPartner: "{one} and {two} are partners",
  recEvents: "Life events",
  recSource: "Source",
  recSourceHelp:
    "Written against everyone this record touches, so the next person to read the tree can see where it came from.",
  recSourceTitle: "Title",
  recSourceCitation: "Citation",
  recSourceUrl: "Link",
  recSourceWrite: "Save this source and cite it",
  recApply: "Apply {count} of these",
  recApplyHint:
    "Saved through your own account, and undoable from the history.",
  recPrevious: "Previous",
  recNext: "Next",
  recStepOf: "{step} of {total}",
  recApplying: "Applying…",
  recAppliedTitle: "Done",
  recSummaryCounts: "{applied} applied, {skipped} skipped, {failed} failed.",
  recSourceNotUndoable:
    "People, relationships and life events can be undone from the history. The source row cannot — remove it by hand if you change your mind.",
  recOpenHistory: "Open the history",
  recResultPersonCreate: "Added {name}",
  recResultPersonMatch: "Matched {name}",
  recResultFields: "Filled in details for {name}",
  recResultRelation: "Linked {name}",
  recResultEvent: "Life event for {name}",
  recResultSource: "Source and citations",

  // Record types
  recTypeBirth: "Birth record",
  recTypeBaptism: "Baptism record",
  recTypeMarriage: "Marriage record",
  recTypeMarriageBanns: "Marriage banns",
  recTypeDeath: "Death record",
  recTypeBurial: "Burial record",
  recTypeCensus: "Census",
  recTypeResidence: "Population register",
  recTypeMilitary: "Militia register",
  recTypeNotarial: "Notarial deed",
  recTypeOther: "Record",

  // Roles on a record
  recRoleSubject: "subject",
  recRoleChild: "child",
  recRoleFather: "father",
  recRoleMother: "mother",
  recRoleBride: "bride",
  recRoleGroom: "groom",
  recRolePartner: "partner",
  recRoleDeceased: "deceased",
  recRoleWitness: "witness",
  recRoleInformant: "informant",
  recRoleOther: "also named",

  recConfidenceHigh: "clearly legible",
  recConfidenceMedium: "readable",
  recConfidenceLow: "hard to read",

  // Why the matcher thinks two people are the same
  recWhyNameExact: "same name",
  recWhySurname: "same surname",
  recWhyFirstName: "same first name",
  recWhyFirstNamePrefix: "similar first name",
  recWhyBirthYearExact: "same birth year",
  recWhyBirthYearClose: "birth year within two",
  recWhyDeathYearExact: "same year of death",
  recWhyDeathYearClose: "year of death within two",
  recWhyBirthPlace: "same birthplace",
  recWhyDeathPlace: "same place of death",

  // Permission modes — named after the ones people already know
  recModeConfirmEach: "Ask every time",
  recModeConfirmEachLike: "like manual approve",
  recModeConfirmEachDesc:
    "Every person, link and event is put to you one at a time.",
  recModeReview: "Review, then apply",
  recModeReviewLike: "like plan mode",
  recModeReviewDesc:
    "The whole record is shown as a checklist; one button applies what you left ticked.",
  recModeAuto: "Apply automatically",
  recModeAutoLike: "like bypassing permissions",
  recModeAutoDesc:
    "Anything unmistakable is applied straight away; anything doubtful still waits for you.",
  recModeAutoCount: "{count} were clear enough to apply on their own.",

  // Providers
  recProviderOpenarch: "Open Archives",
  recProviderWikitree: "WikiTree",
  recProviderWebsearch: "Web search",
  recProviderScan: "a scan",
  recProviderOpenarchDesc:
    "The indexed registers of the Dutch archives — births, marriages and deaths from 1811, and church records before that.",
  recProviderWikitreeDesc:
    "Other researchers' profiles. Useful as a lead and a link, never as evidence on its own.",
  recProviderWebsearchDesc:
    "A search of genealogy websites. Off by default: it sends a name to a general search engine rather than to an archive index.",
  recProviderNoKey: "no key set on this installation",

  // AI settings — now the mode popup on the chat composer, not a page
  recSettingsModeTitle: "Applying changes",
  recSettingsModeDesc:
    "Where each review starts. It works like the permission modes in Claude Code.",
  recSettingsAutoWarnLabel: "Read this first",
  recSettingsAutoWarnBody:
    "Automatic applying still happens through the account of whoever is reviewing, under their permissions, and every change lands in the history where it can be undone. Only unmistakable items qualify: a confident match with nothing to overwrite, or a person the tree has never seen.",
  recSettingsCeiling:
    "This is both the starting point and the furthest anyone may go. A reviewer can always switch to something more careful for their own session; nobody can switch to something less careful.",
  recSettingsProvidersTitle: "Where it may search",
  recSettingsProvidersDesc:
    'Only used by "find records", and only ever for someone recorded as deceased.',
  recSettingsPrivacyNote:
    "A search sends a name, a rough year and a place to the service you allow. Living relatives are never included — not filtered out afterwards, but never gathered in the first place.",
  recSettingsSaved: "Saved.",
  recSettingsFailed: "Could not save. Try again.",

  // Vondsten — the nightly background scan and its surfaces
  findsSectionTitle: "Finds",
  findsInboxTitle: "New finds",
  findsInboxIntro:
    "Found overnight by matching each person's name and birth year against Dutch archive indexes on Open Archieven. Nothing is added to your tree until you review a record and approve it yourself.",
  findsHowToReadTitle: "How to read these matches",
  findsConfidenceStrong: "Strong match",
  findsConfidenceGood: "Good match",
  findsConfidencePossible: "Possible match",
  findsConfidenceWeak: "Weak match",
  findsConfidenceStrongHint:
    "Name, birth year and a place already in your tree all line up.",
  findsConfidenceGoodHint:
    "Name and birth year match in a civil or church register.",
  findsConfidencePossibleHint:
    "Only the name and birth year match — check the record itself.",
  findsConfidenceWeakHint:
    "A common name with many hits and no place to tell them apart. Treat with care.",
  findsViewOriginal: "View original record",
  findsBornYear: "b. {year}",
  findsGroupCount: "{count} finds",
  findsGroupCountOne: "1 find",
  findsWeakGroup: "{count} weak matches (common name)",
  findsSameRecordAs: "The same archive record also matched {name}",
  findsEmpty: "No new finds right now. The archives are checked again every night.",
  findsReview: "Review",
  findsDismiss: "Dismiss",
  findsResolveFailed: "Could not open that record just now. Try again in a moment.",
  findsAlreadyHandled:
    "This find has already been handled — someone accepted or dismissed it.",
  findsCountBadge: "{count} new finds",
  findsInReview: "In review",
  findsJumpToReview: "Go to review",
  findsDecidedTitle: "Previously decided",
  findsDecidedEmpty: "No decisions yet.",
  findsDecidedAccepted: "Accepted",
  findsDecidedDismissed: "Dismissed",
  findsRestore: "Restore",
  findsRestoreFailed: "Could not restore that find. Try again in a moment.",
  findsDecidedLoadFailed: "Could not load previously decided finds.",
  findsExplainLabel: "Why this may fit",
  findsExplainHint:
    "Written by AI from this tree and the archive's index entry. Always verify against the original record.",
  aiHintsToggleLabel: "Vondsten — nightly background search",
  aiHintsToggleHelp:
    "Every night, Vondsten looks for archive records about people recorded as deceased. Only their name and birth year are sent.",

  // ── Weerzien / Reunion ──────────────────────────────────────────────
  //
  // The honesty copy here is load-bearing, not boilerplate. A portrayal
  // that a family half-believes is worse than one they enjoy knowing what
  // it is, so the ribbon is never dismissible and the interstitial says
  // "not {name}" in its second sentence rather than in a footnote.
  reunionMeet: "Meet {name}",
  reunionMeetShort: "Meet",
  reunionRibbon:
    "AI portrayal — blends the family's records with imagination of the period",
  // No {name} in the eyebrow on purpose — the name is set large directly
  // underneath it, and saying it twice in four words reads as a form.
  reunionInterstitialEyebrow: "Before you step in",
  reunionInterstitialBody:
    "This is an AI portrayal, not {name}. Everything the family recorded about them is treated as fact and repeated as it stands. The small everyday details in between — a smell, a walk, the weather — are imagined from their time and place. Nothing you say here is saved.",
  reunionInterstitialShort:
    "An AI portrayal built from the family's records. Recorded facts stand; the everyday detail around them is imagined. Nothing is saved.",
  reunionInterstitialEnter: "Step in",
  reunionInterstitialCancel: "Not now",
  reunionTitleCard: "{name}",
  reunionTranscriptLabel: "Conversation",
  reunionTranscriptShow: "Conversation",
  reunionTranscriptHide: "Close conversation",
  reunionComposerPlaceholder: "Say something to {name}…",
  reunionSend: "Say it",
  reunionSending: "…",
  reunionClose: "Leave",
  reunionThin:
    "Not enough is recorded yet to bring {name} to life. Add notes, photos or records to their page first — the more the family writes down, the more there is to say.",
  reunionThinAddNotes: "Open their page",
  reunionThinFindRecords: "Find records",
  reunionRefusal:
    "The portrayal can't go there. Try asking something else.",
  reunionEnded: "The portrait is still again.",
  reunionRateLimited: "Give it a moment — that was a lot at once.",
  reunionDailyLimit: "That's enough for today. Come back tomorrow.",
  reunionDisabled: "Weerzien is switched off for this tree.",
  reunionNotEligible: "Weerzien is only for people the record says have died.",
  reunionNotFound: "That person isn't in this tree.",
  reunionFailed: "Something went wrong. Try again.",
  reunionSignedOut: "You're signed out. Sign in again to continue.",
  reunionNotConfigured: "The AI isn't configured on this installation.",
  reunionRetry: "Try again",
  // Voice (Phase B)
  reunionMute: "Silence the voice",
  reunionUnmute: "Let them speak",
  // No key for the premium-voice downgrade, deliberately: it is specified
  // as SILENT. A visitor cannot act on an ElevenLabs outage, and the
  // difference between two synthetic voices is not worth a line of text
  // in the middle of a conversation with a grandmother.
  // Streaming face (Phase C)
  reunionStreamStarting: "Waking the portrait…",
  reunionStreamEnded: "The portrait rests now.",
  reunionStreamFailed: "The moving portrait isn't available — the picture stays still.",
  reunionModelFailed: "The 3D portrait couldn't load — the photograph remains.",
  // Colour (Phase D)
  photoInColor: "In colour",
  photoOriginal: "Original",
  photoAiColorBadge: "AI colour",
  photoColorize: "Colourise",
  photoColorizing: "Colourising…",
  photoColorizeFailed: "Could not colourise that photo. Try again later.",
  photoColorizeTimeout: "Colourising is taking unusually long. Nothing was changed — try again.",
  photoColorizeDisabled: "Colourising is switched off for this tree.",
  // Weerzien settings — the admin section of the mode popup
  recReunionGroup: "Weerzien",
  recReunionEnable: "Let members talk with someone who has died",
  recReunionEnableHelp:
    "Opens a portrayal built from what this tree records about them. Only for people recorded as deceased; living relatives are never named.",
  recReunionVoiceTitle: "Voice",
  recReunionVoiceOff: "No voice — text only",
  recReunionVoiceBrowser: "The browser's own voice (free, stays on the device)",
  recReunionVoiceElevenlabs: "ElevenLabs (better, sends the reply text to them)",
  recReunionFaceTitle: "The face",
  recReunionFacePortrait: "Living portrait (free, stays on the device)",
  recReunionFaceStream: "Moving portrait (D-ID — sends the photo to them)",
  recReunionFaceModel3d: "3D portrait (free, for people with a generated head)",
  recColorizeLabel: "Colourise black-and-white photos",
  recColorizeHelp:
    "Sends the photo to Replicate once, and keeps the result. The original is never changed or replaced.",
  recReunionExternalNote:
    "The last three send something outside this app and cost money per use. Everything else runs here.",

  // Weerzien Phase E — the generation tier's drawer section. Distinct
  // wording from the reunion-chat error keys above: those speak to
  // whoever is meeting the portrayal, these to the admin queuing the head.
  model3dSectionTitle: "3D portrait",
  model3dGenerate: "Generate 3D portrait",
  model3dRegenerate: "Regenerate",
  model3dRetry: "Retry",
  model3dQueued: "Waiting in line for a free GPU…",
  model3dProcessing: "The face is being built…",
  model3dElapsed: "≈ {n} min",
  model3dActive: "3D portrait active",
  model3dViewInReunion: "View in Weerzien",
  model3dRegenerateWarning:
    "Regenerating takes the current head offline until the new one is ready.",
  model3dRegenFailedKept: "The last regeneration failed — the previous head was kept.",
  model3dChoosePhotoTitle: "Choose a photo",
  model3dChoosePhotoHint: "The 3D portrait is built from this photo.",
  model3dRegenerateTitle: "Regenerate 3D portrait?",
  model3dDialogGenerate: "Generate",
  model3dCaption: "Takes a few minutes.",
  model3dErrorForbidden: "Only a tree owner or administrator can generate 3D portraits.",
  model3dErrorUnauthorized: "Your session has expired. Sign in again to generate a 3D portrait.",
  model3dErrorNoPhoto: "This person doesn't have a gallery photo yet — add one first.",
  model3dErrorAlreadyRunning: "A 3D portrait is already being generated.",
  model3dErrorRateLimited: "Too many attempts — try again in a minute.",
  model3dErrorNotConfigured: "3D generation isn't set up on this installation.",
  model3dErrorDisabled: "3D portraits are switched off for this tree.",
  model3dErrorNoFace: "No clear face was found in the photo — try a different first photo.",
  model3dErrorQualityGate: "The result didn't meet the quality bar.",
  model3dErrorGenerationFailed: "Generation failed. Try again.",
  model3dErrorGeneric: "Something went wrong. Try again.",
} as const;

type TranslationDict = { [K in keyof typeof en]: string };

const nl: TranslationDict = {
  presenceOnline: "Online",
  presenceOnlineHint: "In de afgelopen 90 seconden actief in de app",
  presenceUnknown: "Laatst gezien niet beschikbaar",
  presenceLastSeen: "Laatst gezien {date}",
  // Meta
  appName: "Stamboom",
  appDescription: "Interactieve, multi-gebruiker stamboom",

  // Language switcher
  switchLang: "Nederlands",

  // Header / nav
  navBackToTrees: "← bomen",
  navTree: "Stamboom",
  navSources: "Bronnen",
  navInsights: "Inzichten",
  navMembers: "Leden",
  navMenu: "Menu",
  navTreeNavigation: "Stamboomnavigatie",
  navMembersInvite: "Leden & uitnodigen",
  navManage: "Beheer",
  navMore: "Meer",
  navExplore: "Ontdekken",
  navFamily: "Familie",
  navTreeTools: "Stamboombeheer",
  navSettings: "Instellingen",
  navTrash: "Prullenbak",
  navPrivacy: "Privacy",
  navExport: "Export",
  navEmails: "E-mails",
  navHealth: "Gezondheidsrapport",
  navTools: "Tools",
  navOpenTree: "Boom openen",
  navSearchPerson: "Persoon zoeken",
  navPrint: "Afdrukken / PDF",
  navShare: "Delen",
  navImportGedcom: "GEDCOM importeren (nieuwe boom)",
  navAskAi: "Vraag de AI",
  navColorize: "Foto koloriseren",
  navWeerzien: "Weerzien",
  navToolNotAvailable: "Niet beschikbaar voor deze persoon",
  personPickerTitle: "Zoek een persoon",
  personPickerPlaceholder: "Zoek op naam…",
  personPickerNoResults: "Geen resultaten",
  personPickerSearching: "Zoeken…",
  personPickerError: "Zoeken mislukt — probeer opnieuw",

  // Trees list page
  yourTrees: "Uw bomen",
  yourRole: "Uw rol",
  yourRoleBadge: "Uw rol: {role}",
  renameTree: "Boom hernoemen",
  renameTreeTitle: "Stamboom hernoemen",
  renameTreeHelp:
    "Kies een nieuwe naam voor deze boom. Alleen de eigenaar kan hernoemen.",
  renameTreeEmpty: "Vul een naam in.",
  treeNameLabel: "Boomnaam",
  importHzb: "Boom importeren",
  newTree: "Nieuwe boom",
  searchAllTreesPlaceholder: "Zoek in al uw bomen — naam, of naam en jaartal",
  searching: "Bezig met zoeken…",
  searchAllTreesFailed: "Zoeken is nu niet beschikbaar. Probeer het zo weer.",
  searchTruncated:
    "De beste treffers worden getoond. Voeg een achternaam of jaartal toe om te verfijnen.",
  newTreeTitle: "Stamboom aanmaken",
  newTreeHelp:
    "Begin met een lege boom en voeg daarna personen toe in de visualisatie. Of importeer een Haza-Data .hzb- of GEDCOM-bestand.",
  newTreeChooseHow: "Hoe wilt u beginnen?",
  newTreePlaceholder: "bijv. Familie De Groot",
  createTree: "Boom aanmaken",
  orImportHzb: "Liever een .hzb- of GEDCOM-bestand importeren?",
  startFromScratchTitle: "Vanaf niets beginnen",
  startFromScratchHelp:
    "Begin met een lege boom en voeg een voor een personen toe, startend bij uzelf.",
  importFileTitle: "Bestand importeren",
  importFileHelp:
    "Heeft u al een Haza-Data .hzb- of GEDCOM-export? Breng die direct in.",
  importFileCta: "Een .hzb- of GEDCOM-bestand importeren →",
  signOut: "Uitloggen",
  noTreesYetBefore: "U heeft nog geen bomen.",
  noTreesYetCreate: "Maak uw eerste boom",
  noTreesYetOrImport: "of importeer een .hzb-bestand",
  signedInAsHint:
    "Ingelogd als {email}. Verwachtte u een gedeelde stamboom? Controleer of dit hetzelfde e-mailadres is waarmee de uitnodiging is geaccepteerd — of vraag de eigenaar om een nieuwe uitnodigingslink.",

  // /t/{id}/start — boom zonder personen
  startPageTitle: "Voeg uw eerste persoon toe",
  startPageHelp: "Begin met wie u wilt — de rest voegt u toe vanuit de visuele boom.",
  addFirstPerson: "Persoon toevoegen",
  emptyTreeViewerWaiting:
    "Deze boom heeft nog niemand. Vraag een eigenaar of bewerker om de eerste persoon toe te voegen.",
  emptyTreeTitle: "Deze boom is leeg",
  emptyTreeHelp: "Voeg de eerste persoon toe om te beginnen.",

  // /t/{id}/start — onboardingwizard
  wizardStepLabel: "Stap {current} van {total}",
  wizardBack: "Terug",
  wizardContinue: "Doorgaan",
  wizardSkipStep: "Deze stap overslaan",
  wizardSkipPerson: "Weet ik niet / overslaan",
  wizardDoLater: "Dit doe ik later",
  wizardAboutTitle: "Over wie gaat deze boom?",
  wizardAboutHelp: "Dit bepaalt hoe wij vragen naar de mensen om hen heen.",
  wizardAboutMyself: "Mezelf",
  wizardAboutSomeoneElse: "Iemand anders",
  wizardRootTitleSelf: "Laten we beginnen bij u",
  wizardRootTitleOther: "Laten we beginnen bij hen",
  wizardRootHelp: "Een naam is al genoeg om te beginnen — vul aan wat u weet.",
  wizardBirthDateLabel: "Geboortedatum",
  wizardDeathDateLabel: "Overlijdensdatum",
  wizardBirthPlaceLabel: "Geboorteplaats",
  wizardOptionalHint: "Optioneel",
  wizardLivingLabel: "Nog in leven",
  wizardWhyWeAsk:
    "Ook een geschat jaartal of plaatsnaam is genoeg om later archieven te doorzoeken.",
  wizardParentsTitleSelf: "Uw ouders",
  wizardParentsTitleOther: "Hun ouders",
  wizardParentsHelp: "Voeg er een toe, of allebei — wat u ook weet.",
  wizardFatherLabel: "Vader",
  wizardMotherLabel: "Moeder",
  wizardGrandparentsTitle: "Grootouders",
  wizardGrandparentsHelp: "Hoe verder terug, hoe vaker er archiefstukken opduiken.",
  wizardFathersFather: "Vader van vader",
  wizardFathersMother: "Moeder van vader",
  wizardMothersFather: "Vader van moeder",
  wizardMothersMother: "Moeder van moeder",
  wizardGrandparentsSideSkipped: "Voeg eerst {parent} toe om hun ouders vast te leggen.",
  wizardDiscoveryTitle: "Archieven doorzoeken",
  wizardDiscoveryHelp:
    "Wij controleren archieven op stukken over de personen die u zojuist heeft toegevoegd.",
  wizardDiscoveryFound: "{count} mogelijke archiefstukken over {name}",
  wizardDiscoveryNothing: "Niets gevonden voor {name} — dat is normaal bij weinig gegevens.",
  wizardDiscoverySearching: "Zoeken naar {name}…",
  wizardDiscoveryReview: "Bekijken",
  wizardDiscoveryLivingNote:
    "Levende personen worden nooit doorzocht — vondsten komen alleen van uw overleden voorouders.",
  wizardDiscoveryLater: "U kunt altijd vanaf iemands pagina naar archiefstukken zoeken.",
  wizardDiscoveryRetry: "Opnieuw proberen",
  wizardDiscoveryApplied: "Toegepast — {count} bijgewerkt",
  wizardDoneTitle: "Uw boom is klaar",
  wizardDoneSummary: "U heeft {count} personen toegevoegd. Voeg er altijd meer toe vanuit de visuele boom.",
  wizardOpenTree: "Mijn boom openen",
  wizardPreviewTitle: "Voorbeeld",
  wizardPreviewEmptySlot: "Nog niet toegevoegd",
  wizardPartnerLinked: "Gekoppeld als partners",

  // Account menu / page
  accountMenu: "Accountmenu",
  signedIn: "Ingelogd",
  language: "Taal",
  account: "Account",
  settings: "Instellingen",
  accountIntro: "Uw profiel, accountgegevens, taal en sessie.",
  profile: "Profiel",
  session: "Sessie",
  signedInWithEmail: "Ingelogd met e-mail",
  signedInWithGoogle: "Ingelogd met Google",
  displayName: "Weergavenaam",
  displayNameHelp:
    "Zichtbaar voor andere leden van bomen die u deelt. Laat leeg om uw e-mail te gebruiken.",
  displayNamePlaceholder: "bijv. Julian de Groot",
  displayNameSaved: "Opgeslagen.",
  accountAboutTitle: "Over",
  accountBioLabel: "Bio",
  accountBioHelp: "Zichtbaar op uw profiel, voor leden van bomen die u deelt.",
  accountLocationLabel: "Locatie",
  accountLocationPlaceholder: "bijv. Rotterdam",
  accountAboutSaved: "Opgeslagen.",
  save: "Opslaan",
  saving: "Opslaan…",
  forgotPassword: "Wachtwoord vergeten?",
  forgotPasswordTitle: "Wachtwoord opnieuw instellen",
  forgotPasswordHelp:
    "Voer uw e-mailadres in en we sturen u een link om een nieuw wachtwoord te kiezen.",
  forgotPasswordSent:
    "Als er een account bestaat voor {email}, is er een resetlink onderweg. Controleer uw inbox en spamfolder.",
  forgotPasswordSentTitle: "Check uw e-mail",
  forgotPasswordSendAgain: "Niets ontvangen? Stuur opnieuw een link",
  sendResetLink: "Resetlink versturen",
  resetPasswordTitle: "Kies een nieuw wachtwoord",
  resetPasswordHelp:
    "U bent ingelogd als {email}. Kies hieronder een nieuw wachtwoord.",
  setNewPassword: "Nieuw wachtwoord instellen",
  changeEmail: "E-mail wijzigen",
  changeEmailHelp:
    "We sturen een bevestigingslink naar het nieuwe adres. De wijziging is pas actief nadat u erop klikt.",
  newEmail: "Nieuw e-mailadres",
  changeEmailSent: "Bevestigingslink verstuurd naar {email}.",
  changePassword: "Wachtwoord wijzigen",
  changePasswordHelp: "Voer uw huidige wachtwoord in, daarna uw nieuwe.",
  currentPassword: "Huidig wachtwoord",
  newPassword: "Nieuw wachtwoord",
  confirmNewPassword: "Bevestig nieuw wachtwoord",
  passwordsDontMatch: "Wachtwoorden komen niet overeen.",
  passwordChanged: "Wachtwoord bijgewerkt.",
  wrongCurrentPassword: "Huidig wachtwoord is onjuist.",
  twoFactor: "Tweestapsverificatie",
  twoFactorHelp:
    "Voegt een tweede stap toe bovenop uw wachtwoord: een beveiligingssleutel, Touch ID of een 6-cijferige code uit een authenticator-app.",
  yesDisable: "Ja, uitschakelen",
  cancel: "Annuleren",
  preparing: "Voorbereiden…",
  verifyAndEnable: "Verifiëren & inschakelen",
  verificationCode: "Verificatiecode",
  manualKey: "Handmatige sleutel",
  twoFactorStep1:
    "Installeer een authenticator-app (Google Authenticator, 1Password, Authy).",
  twoFactorStep2: "Scan de QR-code, of plak de handmatige sleutel.",
  twoFactorStep3:
    "Voer de 6-cijferige code in die de app toont om te bevestigen.",
  twoFactorEnabledOk: "Tweestapsverificatie ingeschakeld.",
  twoFactorDisabledOk: "Tweestapsverificatie uitgeschakeld.",
  statusEnabled: "Ingeschakeld",
  statusDisabled: "Niet ingeschakeld",
  twoFactorPromptHelp:
    "Open uw authenticator-app en voer de 6-cijferige code in.",
  verifyAndContinue: "Verifiëren & doorgaan",

  // Tweestapsverificatie: meerdere methodes (beveiligingssleutels, Touch ID, apps)
  twoFactorMethodsTitle: "Uw verificatiemethodes",
  twoFactorAddApp: "Authenticator-app toevoegen",
  twoFactorAddKey: "Beveiligingssleutel of Touch ID toevoegen",
  twoFactorKeyNeedsApp:
    "Stel eerst een authenticator-app in en voeg daarna uw beveiligingssleutel toe. De app is uw reserve als u de sleutel kwijtraakt — en het is wat voorkomt dat iemand die uw wachtwoord al kent er stilletjes een eigen sleutel bij zet.",
  twoFactorRemoveNeedsKeysFirst:
    "Deze authenticator-app beschermt uw beveiligingssleutels. Verwijder eerst uw sleutels, of voeg een tweede authenticator-app toe.",
  twoFactorKeyRegisterNow: "Deze sleutel registreren",
  twoFactorKeyHelp:
    "Een beveiligingssleutel (zoals een YubiKey), Touch ID, Face ID of Windows Hello. Phishingbestendig: werkt alleen op deze site.",
  twoFactorKeyName: "Geef deze sleutel een naam",
  twoFactorKeyNamePlaceholder: "bijv. YubiKey aan mijn sleutelbos",
  twoFactorKeyEnrolledOk: "Beveiligingssleutel toegevoegd.",
  twoFactorKeyRegistering: "Volg de melding van uw browser…",
  twoFactorRemove: "Verwijderen",
  twoFactorRemoveConfirm: "Deze methode verwijderen?",
  twoFactorRemoveLastWarning:
    "Dit is uw enige tweede factor. Verwijderen schakelt tweestapsverificatie voor dit account uit.",
  twoFactorRemovedOk: "Methode verwijderd.",
  twoFactorBackupNudge:
    "U heeft maar één methode. Voeg er nog één toe als reserve — raakt u deze kwijt, dan helpt alleen een handmatige reset u weer binnen.",
  twoFactorMaxReached:
    "U heeft het maximum van {max} methodes bereikt. Verwijder er eerst één.",
  twoFactorSomethingWentWrong:
    "Er ging zojuist iets mis. Probeer het zo meteen opnieuw.",
  twoFactorTooManyAttempts:
    "Te veel pogingen. Wacht even en probeer het opnieuw.",
  twoFactorMethodNotFound: "Die methode staat niet meer op uw account.",
  twoFactorNotSignedIn:
    "U bent niet meer ingelogd. Log opnieuw in en probeer het nog eens.",
  twoFactorBadCode:
    "Die code klopt niet. Controleer uw authenticator-app en probeer het opnieuw.",
  twoFactorUseKey: "Gebruik uw beveiligingssleutel",
  twoFactorUseAppInstead: "Gebruik in plaats daarvan een authenticator-app",
  twoFactorUseKeyInstead: "Gebruik in plaats daarvan een beveiligingssleutel",
  twoFactorKeyPrompt:
    "Raak uw beveiligingssleutel aan, of gebruik Touch ID / Windows Hello.",
  twoFactorKeyFailed:
    "Kon uw beveiligingssleutel niet verifiëren. Probeer opnieuw, of gebruik uw authenticator-app.",
  twoFactorKeyEnrollFailed:
    "Kon die beveiligingssleutel niet toevoegen. Probeer het opnieuw — en als uw browser er niet om vroeg, controleer of de sleutel is aangesloten.",
  twoFactorKeyDuplicate:
    "Die beveiligingssleutel is al geregistreerd. Gebruik een andere sleutel, of bekijk de lijst hierboven.",
  twoFactorKeyUnsupported:
    "Deze browser kan geen beveiligingssleutels gebruiken. Probeer Chrome, Edge of Safari — of stel een authenticator-app in.",
  twoFactorReverify: "Tweestapsverificatie opnieuw doen",
  twoFactorNothingToVerify:
    "Tweestapsverificatie staat niet aan voor dit account, dus er valt hier niets te bevestigen.",
  twoFactorContinue: "Doorgaan",
  twoFactorNoUsableMethod:
    "Uw account heeft een tweestapsmethode die deze app niet kan opvragen, dus hier valt niets in te vullen. Vraag de eigenaar van de stamboom om die te resetten — daarna kunt u een beveiligingssleutel of authenticator-app instellen.",
  twoFactorTypeKey: "Beveiligingssleutel",
  twoFactorTypeApp: "Authenticator-app",
  twoFactorTypePhone: "Telefoon",
  twoFactorAddedOn: "Toegevoegd op {date}",
  twoFactorUnnamedKey: "Naamloze sleutel",
  mfaStepUpRequired: "Bevestig eerst uw tweede factor en probeer het opnieuw.",
  mfaStepUpStale:
    "Voor deze actie moet u uw tweede factor opnieuw verifiëren — de laatste controle is ouder dan 15 minuten.",
  mfaStepUpUnavailable:
    "We konden uw sessie zojuist niet verifiëren. Probeer het zo nog eens.",

  // Import page
  importAFamilyTree: "Importeer een stamboom",
  back: "Terug",
  importDescBefore: "Upload een",
  importDescAfter:
    "back-upbestand van Haza-Data. We verwerken de personen en relaties en maken een nieuwe boom aan waarvan u de eigenaar bent. Verwacht 10–15 s voor een boom van circa 13.000 personen.",
  treeName: "Boomnaam",
  treeNamePlaceholder: "bv. Papa's kant",
  dragDropFile: "Sleep een .hzb bestand hiernaartoe",
  orClickToBrowse: "of klik om te bladeren",
  pickDifferentFile: "Kies een ander bestand",
  pickFileFirst: "Kies eerst een .hzb bestand.",
  giveTreeName: "Geef de boom een naam.",
  importing: "Importeren…",
  import: "Importeer",
  importedLine:
    "Geïmporteerd {persons} personen en {relations} relaties in {seconds} s.",
  orphanSkipped: "({n} verweesde relaties overgeslagen.)",
  redirecting: "Doorverwijzen…",

  // GEDCOM-export
  exportSettingsTitle: "Exporteer deze boom",
  exportIntro:
    "Download alles in deze boom als GEDCOM 5.5.1-bestand — het formaat dat Ancestry, FamilySearch, Gramps, MyHeritage en RootsMagic allemaal lezen. Uw gegevens zijn van u; zo gaan ze mee.",
  exportIncludedHeading: "Wat er in het bestand staat",
  exportIncludedPersons: "{n} personen, met namen, datums en plaatsen",
  exportIncludedRelations: "{n} relaties, inclusief huwelijken en scheidingen",
  exportIncludedEvents:
    "Levensgebeurtenissen — dopen, begrafenissen, beroepen, woonplaatsen en de rest",
  exportIncludedSources: "Bronnen en bronverwijzingen",
  exportIncludedHidden:
    "{n} verborgen personen. Die zitten er WEL in: u ziet ze in de app, dus een export van uw eigen boom geeft u uw eigen boom.",
  exportExcludedHeading: "Wat er niet in kan",
  exportExcludedMedical:
    "Medische gegevens. GEDCOM heeft er geen structuur voor, en diagnoses als platte tekst in een bestand zetten dat mensen rondmailen is precies wat de versleuteling op die gegevens moet voorkomen.",
  exportExcludedPhotos:
    "Foto's en portretten. GEDCOM kan alleen naar een bestandspad verwijzen, en dat pad wijst naar onze opslag — nutteloos voor wie het bestand opent.",
  exportExcludedApproxDates:
    "Een datum die we niet in GEDCOM-syntaxis konden uitdrukken komt tussen haakjes als tekst mee. Hij blijft woord voor woord bewaard, maar andere programma's tonen hem als tekst in plaats van erop te sorteren.",
  exportExcludedSameSex:
    "GEDCOM 5.5.1 kent één man- en één vrouwplek per gezin. Bij paren van gelijk geslacht blijven beide partners behouden, maar wie in welke plek terechtkomt is willekeurig.",
  exportDownload: "Download GEDCOM",
  exportMfaNote:
    "Opent in een nieuw tabblad. U wordt eerst om uw tweede factor gevraagd — dit bestand is de meest volledige kopie van de gegevens van uw familie die de app kan maken.",

  // GEDCOM-import
  dragDropFileAny: "Sleep een .hzb- of .ged-bestand hiernaartoe",
  pickFileFirstAny: "Kies eerst een .hzb- of .ged-bestand.",
  importDescGedcom:
    "GEDCOM-bestanden (.ged) uit Ancestry, FamilySearch, Gramps, MyHeritage of RootsMagic werken ook.",
  gedcomImportedTitle: "Import voltooid",
  gedcomImportedLine:
    "Geïmporteerd {persons} personen, {relations} relaties en {events} gebeurtenissen in {seconds} s.",
  gedcomCountsHeading: "Wat is aangemaakt",
  gedcomCountPlaces: "Plaatsen",
  gedcomCountPersons: "Personen",
  gedcomCountRelations: "Relaties",
  gedcomCountEvents: "Gebeurtenissen",
  gedcomCountSources: "Bronnen",
  gedcomCountCitations: "Bronverwijzingen",
  gedcomSkippedHeading: "Overgeslagen",
  gedcomSkippedOrphanRelations:
    "{n} relaties waarvan de personen niet in het bestand stonden",
  gedcomSkippedDuplicateRelations: "{n} dubbele relaties samengevoegd",
  gedcomSkippedOrphanEvents: "{n} gebeurtenissen zonder aanknopingspunt",
  gedcomEncodingHeading: "Tekenset",
  gedcomEncodingLine: "Opgegeven {declared}, gelezen als {detected}.",
  gedcomEncodingUndeclared: "Niet opgegeven; gelezen als {detected}.",
  gedcomVersionLine: "GEDCOM-versie {version}.",
  gedcomWarningsHeading: "Opmerkingen over dit bestand",
  gedcomWarningsNone: "Niets bijzonders — elk record is netjes overgenomen.",
  gedcomArchivedHeading: "Bewaard maar niet getoond",
  gedcomArchivedLine:
    "{n} records bevatten gegevens waarvoor deze app geen plek heeft. Ze zijn gearchiveerd bij het originele bestand en worden weer meegeschreven als u deze boom exporteert.",
  gedcomUnknownTagsLine: "Onbekende tags: {tags}",
  gedcomStatsTruncated:
    "Deze lijst is ingekort — de volledige details staan in het gearchiveerde bestand.",
  gedcomOpenTree: "Open boom",
  gedcomBackToTrees: "Terug naar bomen",
  gedcomWarningLine: "regel {line}",
  gedcomWarningOccurrences: "{n}×",

  // GEDCOM-waarschuwingscodes. De importer bewaart een code met parameters,
  // nooit lopende tekst, zodat hetzelfde rapport in beide talen klopt.
  gedcomWarn_encoding_declared_mismatch:
    "Het bestand zei {declared} te zijn, maar de bytes zijn {detected}. We volgen de bytes.",
  gedcomWarn_encoding_undecodable_byte:
    "{count} tekens konden niet worden gelezen en zijn vervangen.",
  gedcomWarn_encoding_unknown_charset: "Onbekende tekenset “{declared}”.",
  gedcomWarn_encoding_ansel_unknown_byte: "Onbekende ANSEL-byte {byte}.",
  gedcomWarn_line_too_long: "Een regel van {length} tekens is overgeslagen.",
  gedcomWarn_line_malformed: "Een regel kon niet worden gelezen.",
  gedcomWarn_level_jump:
    "Het bestand sloeg een niveau over; de gegevens zijn behouden.",
  gedcomWarn_cap_lines:
    "Het bestand heeft meer regels dan we hebben gelezen ({seen} van {limit}).",
  gedcomWarn_cap_records:
    "Het bestand heeft meer records dan we hebben gelezen.",
  gedcomWarn_cap_depth: "Enkele diep geneste gegevens zijn overgeslagen.",
  gedcomWarn_cap_value_length: "Een zeer lange waarde is ingekort.",
  gedcomWarn_missing_trailer:
    "Het bestand eindigt zonder afsluiting — het is mogelijk afgekapt.",
  gedcomWarn_missing_header: "Het bestand heeft geen koprecord.",
  gedcomWarn_date_unparsed:
    "Een datum is exact overgenomen maar kon niet als datum worden gelezen.",
  gedcomWarn_date_calendar_escape:
    "Een datum in de {calendar}-kalender is overgenomen zoals geschreven; we rekenen die niet om.",
  gedcomWarn_date_phrase_only:
    "Een datum stond er als vrije tekst en is zo overgenomen.",
  gedcomWarn_xref_dangling:
    "Een {from}-verwijzing wees naar {xref}, dat niet in het bestand staat.",
  gedcomWarn_xref_duplicate:
    "{xref} is twee keer gedefinieerd; de eerste is gebruikt.",
  gedcomWarn_parent_child_cycle:
    "Iemand is zijn of haar eigen voorouder ({length} stappen). Overgenomen zoals aangetroffen.",
  gedcomWarn_extra_parents:
    "Een persoon heeft {count} ouders. Alle ouders zijn behouden.",
  gedcomWarn_second_name_aliased:
    "Een extra naam is bewaard als alias-gebeurtenis.",
  gedcomWarn_notes_truncated: "Een notitie van {length} tekens is ingekort.",
  gedcomWarn_remarriage_collision:
    "Een paar komt in meerdere gezinnen voor. Het latere huwelijk is als gebeurtenis bewaard.",
  gedcomWarn_asso_duplicate:
    "Een verband dat van beide kanten was vastgelegd, is samengevoegd.",
  gedcomWarn_duplicate_vital_event:
    "Een tweede {tag} is als gebeurtenis bewaard in plaats van de eerste te vervangen.",
  gedcomWarn_adoption_archived:
    "Een adoptie is als gebeurtenis bewaard; het afstammingsdetail is gearchiveerd.",
  gedcomWarn_sensitive_tag_archived:
    "Een {tag} is gearchiveerd in plaats van getoond — identiteitsnummers horen niet in de tijdlijn.",
  gedcomWarn_divorce_filing_not_ending:
    "Een {tag} is als gebeurtenis bewaard. Dat beëindigt de relatie op zichzelf niet.",
  gedcomWarn_single_spouse_family:
    "Een gezin met één partner en zonder kinderen is overgeslagen.",
  gedcomWarn_same_sex_slot_assignment:
    "GEDCOM kent één man- en één vrouwplek; beide partners zijn behouden.",
  gedcomWarn_version_not_551:
    "Dit is GEDCOM {version}. We lezen het als 5.5.1 en archiveren wat niet paste.",

  // Tree dashboard
  dashboard: "Dashboard",
  persons: "Personen",
  relations: "Relaties",
  placeholders: "N.N. plaatshouders",
  first10Persons: "Eerste 10 personen",
  openVisualTree: "Open visuele boom →",
  backToTrees: "Terug naar bomen",

  // Trash page
  recentlyDeleted: "Onlangs verwijderd",
  backToTree: "Terug naar boom",
  nothingInTrash:
    "Niets hier. Verwijderde personen verschijnen hier zodat u ze kunt herstellen.",
  restore: "Herstellen",
  restoring: "Herstellen…",
  deleted: "Verwijderd",
  relationSingular: "relatie",
  relationPlural: "relaties",
  saved: "opgeslagen",
  restoredOk: 'Hersteld "{name}".',
  restoredWithSkipped:
    'Hersteld "{name}" maar {n} {relations} overgeslagen (het andere eindpunt bestaat niet meer).',
  trashCount: "{count} in prullenbak",
  selectAll: "Alles selecteren",
  selectRow: "Selecteer {name}",
  selectedCount: "{count} geselecteerd",
  restoreSelected: "Herstellen ({count})",
  deleteSelected: "Verwijderen ({count})",
  deleteSelectedTitle: "{count} permanent verwijderen?",
  deleteSelectedWarning:
    "Deze prullenbak-items en de momentopnamen van hun relaties worden gewist. Daarna kunnen de verwijderingen niet meer ongedaan worden gemaakt.",
  deleteSelectedPhrase: "verwijder {count} voorgoed",
  typePhraseToConfirm: "Typ “{phrase}” om te bevestigen:",
  yesDeleteSelected: "Ja, verwijderen",
  deletedSelectedOk: "{count} voorgoed verwijderd.",
  deletedSelectedPartial:
    "{deleted} verwijderd, {failed} kon niet verwijderd worden.",
  restoredCountOk: "{count} hersteld uit de prullenbak.",
  restoredAllWithSkipped:
    "{restored} hersteld, maar {skipped} relaties konden niet opnieuw worden gekoppeld ({relations}).",
  restoredAllPartial: "{restored} hersteld, {failed} kon niet hersteld worden.",

  // Members page
  members: "Leden",
  notOwnerMsg:
    "Alleen de boomeigenaar kan leden en uitnodigingen beheren. Uw huidige rol:",
  notManagerMsg:
    "Alleen een beheerder of de eigenaar kan leden en uitnodigingen beheren. Uw huidige rol:",
  membersCount: "Leden ({count})",
  noMembersYet: "Nog geen leden.",
  joined: "lid geworden {date}",
  roleOwner: "eigenaar",
  roleViewer: "bekijker",
  roleEditor: "redacteur",
  roleAdmin: "beheerder",
  requestEditAccess: "Vraag bewerkrechten aan",
  accessRequested: "Aanvraag verstuurd",
  accessRequestSent: "Aanvraag verstuurd — de eigenaar is geïnformeerd.",
  accessRequestFailed: "Kon aanvraag niet verzenden. Probeer opnieuw.",
  accessRequestRateLimited: "Te veel aanvragen. Probeer later opnieuw.",
  sending: "Versturen…",
  remove: "Verwijderen",
  leaveTree: "Stamboom verlaten",
  leaveTreeConfirm:
    "“{name}” verlaten? U verliest toegang tot u opnieuw wordt uitgenodigd.",
  leaveTreeConfirmYes: "Ja, verlaten",
  leavingTree: "Bezig met verlaten…",
  thisTree: "deze stamboom",
  leaveTreeSectionHint:
    "Verwijder uw eigen toegang tot deze boom. Om terug te komen heeft u een nieuwe uitnodiging nodig.",
  roleChangedOk: "Rol van {name} gewijzigd naar {role}.",
  inviteRoleChangedOk: "Uitnodigingsrol gewijzigd naar {role}.",
  inviteCreatedOk: "Uitnodigingslink aangemaakt.",
  inviteRevokedOk: "Uitnodigingslink ingetrokken.",
  memberRemovedOk: "{name} verwijderd uit deze boom.",
  inviteLinkCopiedOk: "Uitnodigingslink gekopieerd.",
  createInviteLink: "Maak een uitnodigingslink",
  roleLabel: "Rol",
  viewerDescription: "Kan de boom zien",
  editorDescription: "Kan de boom zien en bewerken",
  adminDescription: "Kan bewerken en privacy beheren",
  creating: "Aanmaken…",
  createLink: "Maak link",
  inviteEmailLabel: "Koppel aan e-mail (optioneel)",
  inviteEmailPlaceholder: "naam@voorbeeld.nl",
  inviteEmailHint:
    "Indien ingevuld kan alleen een account met dit e-mailadres de uitnodiging accepteren.",
  shareLinkExpires: "Deel deze link — verloopt over 72 uur.",
  copied: "Gekopieerd",
  copy: "Kopieer",
  pendingInvites: "Openstaande uitnodigingen ({count})",
  none: "Geen.",
  copyLink: "Kopieer link",
  revoke: "Intrekken",
  expired: "verlopen",
  acceptedInvites: "Geaccepteerd ({count})",
  acceptedAt: "geaccepteerd {date}",
  membersSectionIntro:
    "Mensen met toegang tot deze boom. Pas hun rol op elk moment aan.",
  membersSectionIntroReadonly:
    "Mensen met toegang tot deze boom. Alleen de eigenaar kan rollen wijzigen of leden verwijderen.",
  invitesSectionTitle: "Uitnodigingen ({count})",
  invitesSectionIntro:
    "Uitnodigingslinks die u heeft gemaakt: open links, plus één geaccepteerde regel per persoon (de laatste als ze meerdere van uw links gebruikten).",
  inviteStatusPending: "Nog niet geaccepteerd",
  inviteStatusAccepted: "Geaccepteerd",
  inviteStatusExpired: "Verlopen",
  inviteAwaitingAcceptance: "Wacht tot iemand de link opent",
  inviteAcceptedByRemoved: "Geaccepteerd (lid daarna verwijderd)",
  noInvitesYet: "Nog geen uitnodigingen. Maak hierboven een link.",
  changeMemberRoleLabel: "Rol wijzigen",
  changeInviteRoleLabel: "Uitnodigingsrol",

  // Privacy settings page
  privacySettingsTitle: "Privacy — verborgen personen",
  privacySettingsIntro:
    "Personen op deze lijst zijn verborgen voor iedereen die de boom opent, behalve eigenaren en beheerders die “Toon verborgen” aanzetten in het boomvenster. Zichtbaar maken toont ze weer voor iedereen.",
  noHiddenPersons:
    "Nog geen verborgen personen. Gebruik het vinkje in het bewerkingspaneel van een persoon om ze te verbergen.",
  hiddenPersonsCount: "Verborgen personen ({count})",
  unhide: "Zichtbaar maken",
  working: "Bezig…",

  // Email settings page
  emailSettingsTitle: "E-mailupdates",
  emailSettingsIntro:
    "Hoe vaak deze stamboom zijn leden mailt, en wie hij aanschrijft. Iedereen kan beide e-mails voor zichzelf uitzetten bij de eigen accountinstellingen — dat gaat hier altijd voor.",
  emailSettingsDigestTitle: "Samenvatting van wijzigingen",
  emailSettingsDigestDesc:
    "Wat er is toegevoegd, aangepast of verwijderd. Wordt alleen verstuurd als er echt iets is veranderd.",
  emailSettingsStoryTitle: "Verhaal over een voorouder",
  emailSettingsStoryDesc:
    "Een kort stuk over één overleden persoon, geschreven op basis van wat deze stamboom vastlegt. Elke keer iemand anders.",
  emailSettingsStoryAiNotice:
    "Deze e-mails worden door een AI-model geschreven op basis van wat er in deze stamboom staat. Details kunnen niet kloppen, of er wordt een verband gelegd dat niemand heeft vastgelegd. Elk verhaal vermeldt dat bovenaan, en de stamboom zelf blijft leidend.",
  emailSettingsFrequencyLabel: "Hoe vaak",
  emailFreqOff: "Uit",
  emailFreqDaily: "Elke dag",
  emailFreqWeekly: "Elke week",
  emailFreqBiweekly: "Om de week",
  emailFreqMonthly: "Elke maand",
  emailSettingsRolesLabel: "Versturen naar",
  emailSettingsRolesMin: "Kies minstens één rol, of zet deze e-mail op “Uit”.",
  emailSettingsPersonalNote:
    "Leden die zich zelf hebben afgemeld blijven afgemeld, welke rollen je hier ook kiest.",
  emailSettingsSave: "Instellingen opslaan",
  emailSettingsSaving: "Opslaan…",
  emailSettingsSaved: "Opgeslagen.",
  emailSettingsFailed: "Opslaan is niet gelukt. Probeer het opnieuw.",

  // Invite landing page
  familyTreeInvite: "Stamboom uitnodiging",
  invalidInvite: "Deze uitnodigingslink is ongeldig of al verlopen.",
  goToYourTrees: "Ga naar uw bomen",
  inviteAlreadyUsed: "Deze uitnodiging is al gebruikt.",
  openTree: 'Open "{name}"',
  inviteExpired:
    "Deze uitnodiging is verlopen. Vraag de eigenaar om een nieuwe.",
  youveBeenInvitedTo: "U bent uitgenodigd voor",
  youllJoinAs: "U wordt lid als",
  signInToAccept: "Inloggen om te accepteren",
  createAccountAndAccept: "Account aanmaken & accepteren",
  signedInAs: "Ingelogd als {email}.",
  switchAccount: "Wissel van account",
  inviteSignedInWarning:
    "U bent ingelogd als {email}. Als u deze uitnodiging accepteert, wordt de stamboom aan dit account gekoppeld. Was de uitnodiging voor iemand anders? Wissel dan eerst van account.",
  inviteAlreadyMemberWarning:
    "U bent al lid van deze stamboom als {role} (ingelogd als {email}). Opnieuw accepteren verandert dat niet — wissel van account als u met een andere gebruiker wilt deelnemen.",
  inviteOwnLinkBlocked:
    "Dit is uw eigen uitnodigingslink. Deel hem met iemand anders — u kunt hem niet zelf accepteren.",
  inviteAlreadyMemberShort: "U bent al lid van deze stamboom.",
  joiningInvite: "Aanmelden…",
  acceptInvite: "Uitnodiging accepteren",
  inviteAutoAcceptFailed:
    "Automatisch aanmelden is niet gelukt. Gebruik de knop hieronder.",

  // Login page
  createAnAccount: "Account aanmaken",
  signInToContinue: "Inloggen om door te gaan",
  emailLabel: "E-mail",
  passwordLabel: "Wachtwoord",
  confirmPasswordLabel: "Wachtwoord bevestigen",
  showPassword: "Tonen",
  hidePassword: "Verbergen",
  createAccount: "Account aanmaken",
  signIn: "Inloggen",
  signingIn: "Bezig met inloggen…",
  continueWithGoogle: "Doorgaan met Google",
  orDivider: "of",
  alreadyHaveAccount: "Heb je al een account? Inloggen",
  needAnAccount: "Geen account? Registreren",
  needAnAccountInviteOnly:
    "Geen account? Vraag de eigenaar van de stamboom om een uitnodigingslink.",
  signupInviteOnlyTitle: "Uitnodiging vereist",
  signupNeedsInviteNotice:
    "Om lid te worden van een stamboom heb je een uitnodigingslink van de eigenaar nodig. Open die link om je account aan te maken — registreren hier zonder uitnodiging geeft geen toegang tot andermans stamboom.",
  signupBlockedNoInvite:
    "Nieuwe accounts zijn alleen via uitnodiging. Open de uitnodigingslink die je van de eigenaar hebt ontvangen om een account aan te maken. Heb je er geen? Vraag om een nieuwe uitnodiging.",
  signupViaInviteNotice:
    "Je maakt een account aan om een uitnodiging te accepteren. Na bevestiging van je e-mail word je lid van de stamboom.",
  signupViaInviteTree: "Uitnodiging voor “{name}” als {role}.",
  signupEmailRateLimited:
    "Te veel bevestigingsmails verstuurd. Wacht ongeveer een uur, of ga verder met Google hieronder (geen e-mail nodig).",
  signupRequiresInvite: "Registreren vereist een geldige uitnodigingslink.",
  signupAlreadyRegistered:
    "Dit e-mailadres is al geregistreerd. Check je inbox/spam, of verstuur de verificatie hieronder opnieuw.",
  signupCheckInbox:
    "Check je inbox (en spamfolder) voor een bevestigingslink. Niets ontvangen? Verstuur hieronder opnieuw.",
  signupSuccessTitle: "Account aangemaakt",
  signupSuccessBody:
    "We hebben een bevestigingslink gestuurd naar {email}. Open die e-mail en klik op de link om je account te activeren.",
  signupAlreadyRegisteredTitle: "Account bestaat al",
  signupResendSent:
    "Als dat e-mailadres nog niet bevestigd is, is er een nieuwe verificatielink onderweg. Check je inbox en spamfolder.",
  signupEnterEmailFirst: "Vul eerst een e-mailadres in.",
  authLinkMissingToken:
    "Deze verificatielink is onvolledig. Vraag een nieuwe bevestigingsmail aan en probeer opnieuw.",
  authEmailCooldown:
    "Wacht {seconds} seconden voordat u opnieuw een e-mail aanvraagt.",
  loginTooManyAttempts: "Te veel pogingen. Wacht even.",
  signupConfirmPasswordHint:
    "Vul hetzelfde wachtwoord nog eens in ter bevestiging.",
  signupPasswordTooShort: "Wachtwoord moet minstens 12 tekens zijn.",
  creatingAccount: "Account aanmaken…",
  resendVerificationPrompt: "Geen verificatiemail ontvangen voor {email}?",
  resendVerificationButton: "Verificatiemail opnieuw versturen",
  backToSignIn: "Terug naar inloggen",

  // PersonDrawer — header
  unnamed: "(naamloos)",
  treeErrorTitle: "Er ging iets mis",
  treeErrorBody:
    "De pagina is onverwacht vastgelopen. Je laatste wijziging is mogelijk wel opgeslagen — probeer het opnieuw.",
  treeErrorRetry: "Opnieuw proberen",
  genderLabel: "Geslacht",
  genderMale: "Man",
  genderFemale: "Vrouw",
  genderUnknown: "Onbekend",

  // PersonDrawer — read view labels
  fullName: "Volledige naam",
  firstName: "Voornaam",
  middleName: "Tussenvoegsel",
  surname: "Achternaam",
  nameSyncHint:
    "De volledige naam wijkt af van de losse naamvelden; ze worden daarom niet automatisch gelijk gehouden.",
  nickname: "Roepnaam",
  birth: "Geboorte",
  birthPlace: "Geboorteplaats",
  death: "Overlijden",
  deathPlace: "Overlijdensplaats",
  marriedAbbr: "tr.",
  timelineSection: "Gebeurtenissen",
  eventBaptism: "Doop",
  eventBurial: "Begraven",
  eventCremation: "Crematie",
  eventProfession: "Beroep",
  eventResidence: "Woonplaats",
  eventMarriageBanns: "Ondertrouw",
  eventChurchWedding: "Kerkelijk huwelijk",
  eventDivorce: "Scheiding",
  eventWitnessBaptism: "Doopgetuige",
  eventMarriageWitness: "Huwelijksgetuige",
  eventStillborn: "Doodgeboren",
  eventDeathCircumstance: "Omstandigheden overlijden",
  eventAlias: "Alias",
  eventOrigin: "Herkomst",
  eventOther: "Gebeurtenis",
  eventPartnerLabel: "Met",
  buriedLabel: "Begraven",
  crematedLabel: "Gecremeerd",
  burialKindLabel: "Begraven of gecremeerd",
  primaryBadge: "primair",
  // Life events — bewerken / toevoegen / verwijderen
  editEventTitle: "Gebeurtenis bewerken",
  deleteEventTitle: "Gebeurtenis verwijderen",
  addEvent: "+ Gebeurtenis toevoegen",
  eventKindLabel: "Type",
  eventDateStart: "Datum",
  eventDateEnd: "Einddatum",
  eventPlaceLabel: "Plaats",
  eventProfessionLabel: "Beroep",
  eventResidenceLabel: "Woonplaats",
  eventAreaLabel: "Buurt / straat",
  eventHouseNumberLabel: "Huisnummer",
  eventSpecificationLabel: "Toelichting",
  eventAgeLabel: "Leeftijd",
  eventIsPrimaryLabel: "Primaire gebeurtenis voor deze persoon",
  eventInfoLabel: "Notitie",
  confirmDeleteEvent: "Deze gebeurtenis verwijderen?",
  // Medische aandoeningen — sectie in het paneel
  medicalSection: "Medische aandoeningen",
  addCondition: "+ Aandoening toevoegen",
  editConditionTitle: "Aandoening bewerken",
  deleteConditionTitle: "Aandoening verwijderen",
  confirmDeleteCondition: "Deze aandoening verwijderen?",
  conditionCategoryLabel: "Categorie",
  conditionNameLabel: "Aandoening",
  conditionOnsetDateLabel: "Datum ontstaan",
  conditionOnsetAgeLabel: "Leeftijd bij ontstaan",
  viewHealthReport: "Bekijk gezondheidsrapport voorouders",
  medicalLoadFailed: "Kon medische aandoeningen niet laden.",
  retryLoad: "Opnieuw proberen",
  medDocsHeading: "Documenten",
  medDocUpload: "Document toevoegen",
  medDocTitleLabel: "Titel",
  medDocOpen: "Document openen",
  medDocDelete: "Document verwijderen",
  medDocDeleteConfirm: "Verwijderen?",
  medDocConditionHasDocuments:
    "Bij deze aandoening horen documenten. Een beheerder moet die eerst verwijderen.",
  medDocConditionHasDocumentsOwner:
    "Verwijder eerst de gekoppelde documenten voordat je deze aandoening verwijdert.",
  medDocActionFailed:
    "Dat is niet gelukt. Controleer je verbinding en probeer het opnieuw.",
  medCatCardiovascular: "Hart- en vaatziekten",
  medCatCancer: "Kanker",
  medCatMetabolic: "Diabetes & stofwisseling",
  medCatNeurological: "Neurologisch",
  medCatMentalHealth: "Geestelijke gezondheid",
  medCatAutoimmune: "Auto-immuun",
  medCatRespiratory: "Ademhaling",
  medCatGenetic: "Genetisch",
  medCatOther: "Overig",
  // Fotogalerij — sectie in het paneel
  photosSection: "Foto's",
  addGalleryPhoto: "+ Foto toevoegen",
  photosLoadFailed: "Kon foto's niet laden.",
  photoCaptionLabel: "Bijschrift",
  photoCaptionPlaceholder: "bijv. Trouwdag, 1952",
  photoDateTakenLabel: "Wanneer",
  photoDateTakenPlaceholder: "bijv. zomer 1952",
  editPhotoTitle: "Foto bewerken",
  deletePhotoTitle: "Foto verwijderen",
  confirmDeletePhoto: "Deze foto verwijderen?",
  photoMoveUp: "Naar voren",
  photoMoveDown: "Naar achteren",
  photoOpen: "Foto openen",
  photoPrevious: "Vorige foto",
  photoNext: "Volgende foto",
  photoClose: "Sluiten",
  photoUploadFailed:
    "Kon die foto niet uploaden. Controleer je verbinding en probeer opnieuw.",
  photoActionFailed:
    "Dat is niet gelukt. Controleer je verbinding en probeer opnieuw.",
  loading: "Laden…",
  status: "Status",
  familyStory: "Familieverhaal",
  storyHelp: "Vertel hun levensverhaal in leesbare alinea’s. Bewaar bronverwijzingen, onzekere lezingen en onderzoeksdetails bij Onderzoek en bronnen.",
  researchNotes: "Onderzoeksnotities",
  notes: "Notities",
  statusLiving: "Levend",
  statusDeceased: "Overleden",
  statusUnknown: "Onbekend",
  placeholderNotice:
    "Gemarkeerd als N.N. plaatshouder — verborgen in de visuele boom.",
  personHiddenBadge: "Verborgen voor andere leden van deze stamboom.",
  edit: "Bewerken",

  // PersonDrawer — edit form
  updating: "Opslaan…",
  update: "Opslaan",
  // Kort genoeg om naast Opslaan te passen in de 360px-brede zijbalk.
  undoChanges: "Ongedaan maken",
  unsavedChanges: "Niet opgeslagen",
  changesSaved: "Opgeslagen",
  unsavedLeaveTitle: "Er zijn niet-opgeslagen wijzigingen",
  unsavedLeaveHelp: "Sla ze eerst op, of sluit de bewerkmodus en verlies ze.",
  keepEditing: "Blijven bewerken",
  discardAndClose: "Sluiten zonder opslaan",
  addPhoto: "Foto toevoegen",
  changePhoto: "Foto wijzigen",
  removePhoto: "Verwijderen",
  uploadingPhoto: "Uploaden…",
  profilePhotoFullView: "Profielfoto",
  openProfilePhoto: "Volledige profielfoto bekijken",
  cropPhotoTitle: "Kies de uitsnede",
  cropPhotoHelp: "Sleep de foto op zijn plaats. Zoom in voor de juiste uitsnede.",
  cropPhotoZoom: "Zoom",
  cropPhotoFailed: "Deze foto kon niet worden bijgesneden. Probeer een andere afbeelding.",
  processingPhoto: "Voorbereiden…",
  usePhoto: "Foto gebruiken",
  genderMaleOption: "Man",
  genderFemaleOption: "Vrouw",
  genderUnknownOption: "Onbekend / non-binair",
  datePlaceholder: "bv. 1823 of 12-03-1823",
  statusUnknownOption: "Onbekend",
  statusLivingOption: "Levend",
  statusDeceasedOption: "Overleden",
  placeholderCheckbox: "Plaatshouder (N.N.) — verborgen in de visuele boom",
  hidePersonCheckbox: "Verberg deze persoon in de boom",
  hidePersonHelp:
    "De gegevens blijven bewaard. Alleen eigenaren en beheerders met “Toon verborgen” zien deze persoon nog.",
  hideFamilyTitle: "Verberg de hele familie van deze persoon",
  hideFamilyHelp:
    "Klimt langs de ouders omhoog en verbergt iedereen aan die kant — broers/zussen, grootouders, neven/nichten, en hun partners en afstammelingen. De eigen kinderen en partners van deze persoon blijven zichtbaar.",
  hideFamilyButton: "Verberg hun familie…",
  hideFamilyModalTitle: "Familie verbergen",
  hideFamilyEmpty:
    "Niemand om te verbergen — deze persoon heeft geen familie geregistreerd (of alle familieleden zijn al verborgen).",
  hideFamilyConfirm:
    "De volgende {count} personen worden verborgen. Controleer de lijst — dit omvat iedereen die bereikbaar is via de ouderlijke kant.",
  hideFamilyAndMore: "…en nog {count}",
  hideFamilyConfirmButton: "Verberg {count} personen",
  deleteThisPerson: "Verwijder deze persoon",
  permanentlyDelete: "Permanent verwijderen {name}?",
  deleteWarning:
    "Hun verbindingen in de boom worden verwijderd (links naar ouders, partner en kinderen). De verbonden personen zelf blijven behouden. Verwanten waarvan de enige verbinding via deze persoon liep, zijn mogelijk niet meer bereikbaar — zoek ze op via de zoekfunctie en herstel de verbindingen indien nodig. Dit kan niet ongedaan worden gemaakt.",
  yesDelete: "Ja, verwijderen",
  typeNameToConfirm: "Typ “{name}” om te bevestigen:",
  deleting: "Verwijderen…",
  updatedAt: "bijgewerkt {datetime} UTC",

  // PersonDrawer — relations section
  personSection: "Persoon",
  relationsSection: "Relaties",
  done: "Klaar",
  parentsLabel: "Ouders",
  partnersLabel: "Partners",
  childrenLabel: "Kinderen ({count})",
  noRelations: "Geen",
  addParent: "Voeg ouder toe…",
  addPartner: "Voeg partner toe…",
  addChild: "Voeg kind toe…",
  nameSection: "Naam",
  privacySection: "Privacy",
  divorcedAbbr: "gesch.",
  divorcedLabel: "Gescheiden",
  endedAbbr: "einde",
  markDivorced: "Markeer als gescheiden…",
  undoDivorced: "Scheiding ongedaan maken",
  divorceYearOptional: "Jaar van scheiding (optioneel)",
  divorceDateLabel: "Scheidingsdatum",
  divorcePlaceLabel: "Scheidingsplaats",
  endDateLabel: "Einddatum",
  endPlaceLabel: "Eindplaats",
  divorceDateOptional: "Datum van scheiding (optioneel)",
  divorcePlaceOptional: "Plaats van scheiding (optioneel)",
  editRelation: "Relatie bewerken…",
  relStatusLabel: "Status",
  relStatusActive: "Nog samen",
  relStatusDivorced: "Gescheiden",
  relStatusEnded: "Beëindigd",
  marriageDateLabel: "Trouwdatum",
  marriagePlaceLabel: "Trouwplaats",
  // Soorten relaties — spiegelt de partner_relationship_type enum
  // (migratie 0043) en PARTNER_RELATIONSHIP_TYPE_ENUM in
  // lib/validation/schemas.ts. Alle drie moeten gelijk blijven.
  relTypeLabel: "Soort relatie",
  relTypeMarried: "Gehuwd",
  relTypeChurchMarried: "Kerkelijk gehuwd",
  relTypeBetrothed: "Ondertrouwd",
  relTypePartnership: "Partnerschap",
  relTypeLivingTogether: "Samenwonend",
  relTypeLat: "LAT-relatie",
  relTypeExtramarital: "Buitenechtelijke relatie",
  relTypeOther: "Anders",
  // Afkortingen naast de naam van de partner.
  relAbbrChurchMarried: "tr. (kerk)",
  relAbbrBetrothed: "otr.",
  relAbbrPartnership: "rel.",
  relAbbrLivingTogether: "samenw.",
  relAbbrLat: "LAT",
  relAbbrExtramarital: "buitenecht.",
  secondParentQuestion: "Is {name} ook een ouder van {child}?",
  secondParentPick: "Wie is de andere ouder van {child}?",
  yes: "Ja",
  no: "Nee",
  noneOfThese: "Geen van deze",

  // PersonPicker
  typeAName: "Typ een naam…",
  noMatchCreate: "Geen overeenkomst — nieuwe aanmaken",
  genderForNew: "Geslacht voor nieuwe persoon",
  createNew: '+ Aanmaken "{name}"',

  // FamilyTreeViewer — sidebar
  focused: "Gefocust",
  noFocused: "(geen)",
  bornAbbr: "geb.",
  diedAbbr: "gest.",
  search: "Zoeken",
  searchPlaceholder: "naam…",
  ancestorsLabel: "Voorouders ({count})",
  ancestorsTooltip:
    "Hoeveel generaties ouders, grootouders, overgrootouders… boven de gefocuste persoon worden getoond. Meer = groter overzicht, meer kaarten.",
  descendantsLabel: "Nakomelingen ({count})",
  descendantsTooltip:
    "Hoeveel generaties kinderen, kleinkinderen, achterkleinkinderen… onder de gefocuste persoon worden getoond.",
  highlightLineage: "Markeer afkomstlijn",
  showHiddenPersons: "Toon verborgen personen",
  centerOn: "Centreer op {name}",
  fitAll: "Alles passen",
  zoomIn: "Inzoomen (+)",
  zoomOut: "Uitzoomen (−)",
  nodeCount: "{count} van {total} personen weergegeven",

  // FamilyTreeViewer — canvas
  noNodesFound: "Geen voorouders of nakomelingen gevonden voor deze persoon.",
  showDetails: "Details tonen",
  backTo: "Terug naar",
  backToPerson: "Terug naar {name}",
  visitTrailTitle: "Onlangs bekeken",
  visitTrailOpen: "Toon onlangs bekeken personen",
  zoomHint: "Alles passen (0) · Zoom resetten (1) · Zoom (+/−)",
  loadingTree: "Stamboom laden…",
  computingLayout: "Indeling berekenen…",

  // Stamboomweergave — werkbalk
  moreInfoAbout: "Meer informatie over {label}",
  toolbarSearchPlaceholder: "Zoek een persoon…",
  searchHelp:
    "Zoek op naam — spellingsverschillen en typefouten worden vergeven. Voeg een jaartal toe om te verfijnen: “Jan Jansen 1890”.",
  searchNoResults:
    "Niemand gevonden. Probeer minder woorden, of laat het jaartal weg.",
  toolbarViewLabel: "Weergave",
  toolbarViewClose: "Naaste familie",
  toolbarViewCloseDesc:
    "De persoon in beeld met ouders, grootouders en verdere voorouders, kinderen en kleinkinderen, en broers, zussen en partners. Het duidelijkste overzicht voor de meeste families.",
  toolbarViewExtended: "Uitgebreide familie",
  toolbarViewExtendedDesc:
    "Iedereen die via bloedverwantschap verbonden is — ook neven, nichten, ooms en tantes — plus de partners met wie zij kinderen hebben.",
  toolbarViewDirect: "Alleen directe lijn",
  toolbarViewDirectDesc:
    "Alleen de rechte lijn: alle voorouders erboven en alle nakomelingen eronder. Zonder broers en zussen, partners of aangetrouwde familie.",
  toolbarViewBranch: "Deze tak (nakomelingen)",
  toolbarViewBranchDesc:
    "De persoon in beeld met partner, kinderen en kleinkinderen, en de partners van die kinderen. Niets erboven: één familielijn op zichzelf, zoals u die voor dat deel van de familie op papier zou zetten.",
  toolbarViewEveryone: "Iedereen in de stamboom",
  toolbarViewEveryoneDesc:
    "Alle personen in deze stamboom, ook takken die niet met de persoon in beeld verbonden zijn. Duurt bij grote stambomen het langst om te tekenen.",
  toolbarAncestors: "Voorouders",
  toolbarAncestorsTip:
    "Hoeveel generaties ouders, grootouders en verder terug boven de persoon in beeld worden getoond.",
  toolbarDescendants: "Nakomelingen",
  toolbarDescendantsTip:
    "Hoeveel generaties kinderen en kleinkinderen onder de persoon in beeld worden getoond.",
  toolbarGenerationsFixed:
    "Deze weergave toont altijd alle generaties, deze instellingen hebben hier geen effect.",
  toolbarShowHidden: "Verborgen personen",
  toolbarShowHiddenTip:
    "Alleen zichtbaar voor eigenaren en beheerders. Toont ook personen die voor andere leden verborgen zijn; die worden vager weergegeven.",
  toolbarInView: "In beeld",
  toolbarPersonsShown: "{count} personen",
  toolbarGenerationsShown: "{count} generaties",
  personEditContextFailed: "De bewerkgegevens konden niet worden geladen. De pagina blijft beschikbaar; probeer Bewerken opnieuw.",
  personSharePage: "Persoonspagina delen",
  personShareAccess: "Alleen ingelogde leden van deze stamboom kunnen deze link openen. Delen geeft geen toegang en verandert geen privacyinstellingen. Vraag zo nodig de eigenaar om een uitnodiging.",
  personShareLink: "Paginalink",
  personCopyLink: "Link kopiëren",
  personShareVia: "Delen via…",
  personShareFallback: "Delen is niet beschikbaar. Selecteer de link hierboven en kopieer deze handmatig.",
  personOpenFullPage: "Open volledige pagina",
  personBackToTree: "Terug naar stamboom",
  centerTreeOnPerson: "Centreer de stamboom op deze persoon",
  toolbarCenter: "Centreren",
  toolbarCenterTitle:
    "Zet de weergave terug op de persoon in beeld, zonder de zoom te wijzigen",
  toolbarFit: "Passend maken",
  toolbarFitTitle:
    "Zoom uit tot de hele stamboom in beeld past. In de grotere weergaven is de stamboom daarvoor te breed; dan wordt op de persoon in beeld gecentreerd",
  zoomResetTitle: "Terug naar werkelijke grootte (100%)",
  toolbarHint:
    "Sleep om te verplaatsen · scroll of knijp om te zoomen · klik op een lijn om die familie te markeren",
  treeEmptyView: "Geen personen in beeld",
  treeEmptyViewAction: "Naar dichtstbijzijnde familie",

  // Afdrukken / PDF
  toolbarPrint: "Afdrukken / PDF",
  printTitleBranch: "Nakomelingen van {name}",
  printTitleCouple: "Nakomelingen van {name} en {partner}",
  printTitleFamily: "Familie van {name}",
  printGeneratedOn: "Afgedrukt op {date}",
  printSummary: "{persons} personen · {generations} generaties",
  printButton: "Afdrukken",
  printTip: "Tip: zet “Kop- en voetteksten” uit in het afdrukvenster.",
  printDownloadPdf: "Pdf downloaden",
  printDownloadPdfBusy: "Pdf wordt gemaakt…",
  printDownloadPdfError:
    "De pdf kon niet worden gemaakt. Gebruik Afdrukken en kies “Opslaan als pdf”.",
  printBackToTree: "Terug naar de stamboom",
  printPaperLabel: "Papier",
  printPaperA4: "A4-vellen",
  printPaperA4Sub: "Voor de printer thuis",
  printPaperSheet: "Één groot vel",
  printPaperSheetSub: "Voor e-mail of de drukker",
  printSheetOf: "Blad {n} van {total}",
  printSheetOfGrid: "Blad {n} van {total} · rij {row}, kolom {col}",
  printSheetCount: "{count} vellen",
  printSheetCountCover: "{count} vellen + voorblad",
  printOnePage: "Eén pagina",
  printOnePageCover: "1 vel + voorblad",
  printCoverLabel: "Voorblad",
  printCoverHint:
    "Deze kaart loopt door over {count} vellen. Leg ze neer zoals hieronder; grijze vakken zijn leeg en worden niet afgedrukt.",
  printTooLargeTitle: "Deze weergave is te groot om af te drukken",
  printTooLargeBody:
    "{count} personen passen niet leesbaar op een pagina. Kies een kleinere weergave — “Deze tak (nakomelingen)” of “Naaste familie” — of minder generaties, en druk opnieuw af.",
  printEmpty: "Er is hier niemand om te tonen.",
  printAttribution: "Gemaakt met {app}",

  // Gedeelde takken
  shareBranchButton: "Deel deze tak",
  shareBranchTitle: "Een link naar deze tak",
  shareBranchIntro:
    "Stuur deze link naar de familie in deze tak. Zij zien alleen de personen die hier staan, hebben geen account nodig, en de pagina blijft actueel: wat u later toevoegt, zien zij er vanzelf bij staan.",
  shareBranchWarning:
    "Iedereen die de link heeft kan deze tak bekijken, stuur hem dus alleen naar familie. Verborgen personen worden nooit getoond. U kunt een link altijd weer intrekken op de ledenpagina.",
  shareBranchCreate: "Link aanmaken",
  shareBranchCreating: "Bezig…",
  shareBranchFailed:
    "De link kon niet worden aangemaakt. Probeer het zo nog eens.",
  shareBranchCopy: "Kopiëren",
  shareBranchCopied: "Gekopieerd",
  shareBranchOpen: "Openen",
  shareBranchClose: "Sluiten",
  shareBranchRevoke: "Intrekken",
  shareBranchRevokeConfirm:
    "Deze link intrekken? Wie hem nog heeft, kan de pagina daarna niet meer openen.",
  shareBranchListTitle: "Gedeelde takken",
  shareBranchListEmpty: "Er is nog geen tak gedeeld.",
  shareBranchListIntro:
    "Alleen-lezen links naar één tak van deze stamboom. Wie zo'n link heeft, ziet die tak en verder niets, zonder account.",
  shareBranchRootColumn: "Tak",
  shareBranchCreatedColumn: "Aangemaakt",
  toolbarShare: "Delen",
  shareDialogTitle: "Deze stamboom delen",
  shareAccessTypeLink: "Link (geen account nodig)",
  shareAccessTypeMember: "Lid (met account)",
  shareStartPersonLabel: "Waar de link opent",
  shareBranchRootLabel: "Wiens tak",
  shareBranchChangeRoot: "Kies iemand anders",
  shareBranchDepthLabel: "Generaties nakomelingen",
  shareBranchPreviewInTree: "Bekijk deze tak eerst in de boom",
  shareBranchPrintLimitNote:
    "Meer dan {max} personen: de gedeelde pagina werkt, maar de printversie is dan niet beschikbaar.",
  shareBranchRowDepth: "{count} generaties",
  shareBranchPersonsLoading: "Personen laden…",
  shareBranchPersonsLoadFailed: "De personenlijst kon niet worden geladen. Probeer het opnieuw.",
  sharePageLiveNote:
    "Deze pagina toont altijd de nieuwste versie van deze stamboom. U hebt geen account nodig; wijzigen kunt u hier niets.",
  sharingGroupTitle: "Delen",
  shareShowNotesLabel: "Notities tonen",
  shareShowNotesHint:
    "Notities kunnen privé-opmerkingen over levende personen bevatten. Standaard uit.",
  shareShowPhotosLabel: "Foto's tonen",
  shareEmailLabel: "E-mailadres",
  shareEmailPlaceholder: "naam@voorbeeld.nl",
  shareEmailSend: "Per e-mail versturen",
  shareEmailSending: "Versturen…",
  shareEmailSentOk: "Verstuurd.",
  shareEmailFailed: "De e-mail kon niet worden verstuurd. De link hierboven is nog wel te kopiëren.",
  inviteSendByEmailLabel: "Deze link ook per e-mail versturen",
  shareRowScope: "Bereik: {scope}",
  shareRowNotesOn: "Notities aan",
  shareRowPhotosOff: "Foto's uit",

  // Instellingen per link: wachtwoord, vervaldatum, details van levende
  // personen verbergen, alleen jaartallen. Gelezen door de beheerder die
  // de link aanmaakt (groepslabels, uitleg bij schakelaars) en door de
  // anonieme bezoeker die de link (nog) niet kan openen (ontgrendel-tekst).
  shareGroupWho: "Wie het kan zien",
  shareGroupWhat: "Wat zij zien",
  shareGroupProtection: "Beveiliging",
  shareHideLivingLabel: "Details van levende personen verbergen",
  shareHideLivingHint:
    "Levende personen blijven met naam zichtbaar, maar hun geboortedatum, -plaats en foto worden verborgen.",
  shareYearOnlyLabel: "Alleen jaartallen tonen",
  shareYearOnlyHint: "Datums worden getoond als kaal jaartal, nooit de volledige dag en maand.",
  sharePasswordLabel: "Wachtwoord (optioneel)",
  sharePasswordHint: "Wie de link heeft, heeft ook dit wachtwoord nodig om hem te openen.",
  sharePasswordTooShort: "Gebruik minstens 4 tekens.",
  sharePasswordNotEmailed:
    "Het wachtwoord staat niet in de e-mail — deel dit apart.",
  shareExpiryLabel: "Link verloopt",
  shareExpiryNever: "Nooit",
  shareExpiry1w: "Over 1 week",
  shareExpiry1m: "Over 1 maand",
  shareExpiry1y: "Over 1 jaar",
  shareCreatedTitle: "Link aangemaakt",
  shareCreateAnother: "Nog een link aanmaken",
  shareQrLabel: "Scan om te openen op een telefoon",
  shareRowPassword: "Wachtwoord",
  shareRowExpires: "Verloopt {date}",
  shareRowExpired: "Verlopen",
  shareRowHideLiving: "Levenden verborgen",
  shareRowYearOnly: "Alleen jaartallen",
  shareBranchRowGensUp: "{count} generaties omhoog",

  // Dode / ingetrokken deel-links.
  shareGoneTitle: "Deze link werkt niet",
  shareGoneBody:
    "Deze link toont niets meer — het familielid waar hij over ging is mogelijk verwijderd.",
  shareGoneRevokedBody: "Deze link is door de familie ingetrokken.",
  shareGoneExpiredBody: "Deze link is verlopen.",
  shareGoneInvalidBody: "Deze link bestaat niet.",
  shareGoneAskFamily: "Vraag uw familie om een nieuwe link.",
  shareErrorBody: "Er ging iets mis bij het laden van deze pagina. Probeer het straks nog eens.",

  // Een vergrendelde (met wachtwoord beveiligde) deel-link.
  shareUnlockTitle: "Deze link is met een wachtwoord beveiligd",
  shareUnlockBody: "Voer het wachtwoord in dat u heeft gekregen om deze pagina te bekijken.",
  shareUnlockPasswordLabel: "Wachtwoord",
  shareUnlockSubmit: "Ontgrendelen",
  shareUnlockBusy: "Controleren…",
  shareUnlockWrong: "Dat wachtwoord klopt niet. Probeer het opnieuw.",
  shareUnlockRateLimited: "Te veel pogingen. Wacht een minuut en probeer het opnieuw.",
  shareUnlockFailed: "Er ging iets mis. Probeer het straks nog eens.",

  // Deel- / uitnodigingsmails.
  shareEmailSubject: "Een link naar de stamboom voor u — {treeName}",
  shareEmailIntro:
    "Iemand in uw familie heeft een deel van de stamboom “{treeName}” met u gedeeld. Open de link hieronder — u hebt geen account nodig en kunt niets wijzigen.",
  shareEmailCta: "Bekijk de stamboom",
  inviteEmailSubject: "U bent uitgenodigd voor “{treeName}”",
  inviteEmailIntro:
    "U bent uitgenodigd om lid te worden van de stamboom “{treeName}” als {role}. Open de link hieronder om de uitnodiging te accepteren.",
  inviteEmailExpiryNote: "Deze uitnodigingslink verloopt over {hours} uur.",
  inviteEmailPinnedNote: "Deze werkt alleen als u inlogt met {email}.",
  inviteEmailCta: "Uitnodiging accepteren",
  emailFooterAutomated:
    "Dit is een automatisch bericht van {appName}. Hebt u dit niet verwacht, dan kunt u het negeren.",

  // Gezondheidsrapport voorouders
  healthReportTitle: "Gezondheidsrapport voorouders",
  healthReportFor: "Voor {name}",
  healthReportIntro:
    "Aandoeningen die familieleden hebben vastgelegd voor de directe voorouders van {name}, gegroepeerd per categorie.",
  healthChangePerson: "Wissel van persoon…",
  lineMaternal: "Moederskant",
  linePaternal: "Vaderskant",
  lineBoth: "Beide kanten",
  lineUnknownSide: "Kant onbekend",
  generationSelf: "Zelf",
  generationParents: "Ouders",
  generationGrandparents: "Grootouders",
  generationN: "Generatie {n}",
  healthOccurrenceCount: "{count}×",
  healthNoConditions:
    "Nog geen aandoeningen vastgelegd voor de voorouders van deze persoon.",
  healthLoadFailed:
    "Kon het gezondheidsrapport niet laden. Herlaad de pagina om het opnieuw te proberen.",
  healthReportDisclaimer:
    "Gebaseerd op wat familieleden hier hebben gerapporteerd — dit is geen medisch advies. Raadpleeg altijd een zorgverlener.",

  // Wijzigingsgeschiedenis
  navChanges: "Geschiedenis",
  changesTitle: "Wijzigingsgeschiedenis",
  changesIntro:
    "Alles wat leden in deze stamboom hebben toegevoegd, aangepast of verwijderd.",
  changesEmpty:
    "Nog geen wijzigingen vastgelegd. Alles wat je vanaf nu aanpast, verschijnt hier.",
  changesEmptyPerson: "Nog geen wijzigingen vastgelegd voor deze persoon.",
  changesNoOlder: "Hier begint de vastgelegde geschiedenis van deze stamboom.",
  changesForPerson: "Geschiedenis van {name}",
  changesShowAll: "← Alle wijzigingen",
  changesOlder: "Oudere wijzigingen",
  changesLoadFailed:
    "Kon de wijzigingsgeschiedenis niet laden. Herlaad de pagina om het opnieuw te proberen.",
  changesYou: "Jij",
  changesSomeone: "Een lid",
  changesFormerMember: "Een oud-lid",
  viewPersonHistory: "Bekijk de wijzigingsgeschiedenis",
  // Onvoltooid verleden tijd, niet de voltooid tegenwoordige tijd: het
  // hulpwerkwoord daarvan verschilt per persoon ("jij hebt" tegenover
  // "Anna heeft"), en {actor} is nu eens "Jij" en dan weer een naam.
  // Eén sjabloon kan dat niet allebei goed doen; "voegde toe" wel.
  changesPersonInsert: "{actor} voegde {person} toe",
  changesPersonUpdate: "{actor} werkte {person} bij",
  changesPersonDelete: "{actor} verwijderde {person}",
  changesRelationInsert: "{actor} koppelde {person} en {related}",
  changesRelationUpdate:
    "{actor} werkte de relatie tussen {person} en {related} bij",
  changesRelationDelete: "{actor} ontkoppelde {person} en {related}",
  changesParentInsert: "{actor} maakte {related} ouder van {person}",
  changesParentUpdate: "{actor} wijzigde wie de ouder van {person} is",
  changesParentDelete: "{actor} haalde {related} weg als ouder van {person}",
  changesEventInsert:
    "{actor} voegde een gebeurtenis ({label}) toe bij {person}",
  changesEventUpdate:
    "{actor} werkte een gebeurtenis ({label}) bij bij {person}",
  changesEventDelete:
    "{actor} verwijderde een gebeurtenis ({label}) bij {person}",
  changesEventInsertPlain: "{actor} voegde een gebeurtenis toe bij {person}",
  changesEventUpdatePlain: "{actor} werkte een gebeurtenis bij bij {person}",
  changesEventDeletePlain: "{actor} verwijderde een gebeurtenis bij {person}",
  changesMedicalAdded: "{actor} voegde medische gegevens toe bij {person}",
  changesMedicalUpdated: "{actor} werkte medische gegevens bij van {person}",
  changesMedicalRemoved: "{actor} verwijderde medische gegevens bij {person}",
  changesMedDocAdded: "{actor} voegde een medisch document toe bij {person}",
  changesMedDocUpdated: "{actor} bewerkte een medisch document bij {person}",
  changesMedDocRemoved: "{actor} verwijderde een medisch document bij {person}",
  changesPhotoInsert: "{actor} voegde een foto van {person} toe",
  changesPhotoUpdate: "{actor} bewerkte een foto van {person}",
  changesPhotoDelete: "{actor} verwijderde een foto van {person}",
  changesImported: "{actor} importeerde deze stamboom",
  changesGeneric: "{actor} wijzigde iets",
  changesHintAccepted: "{actor} accepteerde een archiefvondst voor {person} — {label}",
  changesHintAcceptedPlain: "{actor} accepteerde een archiefvondst voor {person}",
  changesHintDismissed: "{actor} negeerde een archiefvondst voor {person} — {label}",
  changesHintDismissedPlain: "{actor} negeerde een archiefvondst voor {person}",
  changesHintRestored: "{actor} zette een archiefvondst voor {person} terug — {label}",
  changesHintRestoredPlain: "{actor} zette een archiefvondst voor {person} terug",
  changesHintViewRecord: "Bekijk de akte",
  changesImportSummary: "{persons} personen · {relations} relaties",
  changesNotesEdited: "aangepast",
  changesChangedTo: "gewijzigd naar",
  changesMedicalRedacted:
    "De inhoud van medische gegevens wordt bewust buiten de geschiedenis gehouden.",
  changesDeletedRestoreHint: "Te vinden in de prullenbak",
  changesDeletedRestored: "Teruggezet in de stamboom",
  changesDeletedPermanently: "Definitief verwijderd — niet in de prullenbak",
  changesToday: "Vandaag",
  changesYesterday: "Gisteren",
  changesRevert: "Deze wijziging ongedaan maken",
  changesRevertConfirm: "De eerdere gegevens terugzetten?",
  changesRevertCancel: "Annuleren",
  changesRevertPending: "Bezig…",
  changesRevertFailed: "Ongedaan maken is niet gelukt. Probeer het opnieuw.",
  changesRevertConflict:
    "Deze gegevens zijn daarna opnieuw aangepast. Ververs de geschiedenis en maak eerst de nieuwste wijziging ongedaan.",
  changesRevertForbidden:
    "Je hebt geen rechten om deze wijziging ongedaan te maken.",
  changesRevertNoEffect:
    "Deze kan niet los ongedaan gemaakt worden: een overlijdensdatum betekent altijd overleden, dus de status verandert niet zolang die datum er staat. Haal eerst de overlijdensdatum weg.",
  changesRevertAlready: "Deze wijziging is al ongedaan gemaakt.",
  changesRevertPersonGone:
    "Deze persoon is daarna verwijderd. Zet hem of haar eerst terug uit de prullenbak.",
  changesRevertTooFast:
    "Dat zijn er veel achter elkaar. Wacht een minuut en probeer het opnieuw.",
  changesRevertDone: "Ongedaan gemaakt.",
  changesRevertPartialNote:
    "Notities en foto's staan niet in de geschiedenis; die blijven zoals ze nu zijn.",

  // ── Filters & zoeken in de geschiedenis (0073) ──
  changesSearchLabel: "Zoeken in de geschiedenis",
  changesSearchPlaceholder: "Zoek op naam, lid of label…",
  changesSearchClear: "Zoekopdracht wissen",
  changesCategoryLabel: "Filter op soort",
  changesCatAll: "Alles",
  changesCatPersons: "Personen",
  changesCatRelations: "Relaties",
  changesCatPhotos: "Foto's",
  changesCatFinds: "Vondsten",
  changesCatMedical: "Medisch",
  changesCatImports: "Import",
  changesActorLabel: "Lid",
  changesActorAll: "Iedereen",
  changesRangeLabel: "Periode",
  changesRangeAll: "Hele geschiedenis",
  changesRange24h: "Laatste 24 uur",
  changesRange7d: "Laatste 7 dagen",
  changesRange30d: "Laatste 30 dagen",
  changesRange1y: "Laatste 12 maanden",
  changesClearFilters: "Filters wissen",
  changesShownCount: "{count} wijzigingen",
  changesShownCountMore: "{count}+ wijzigingen",
  changesNoResults: "Geen wijzigingen gevonden met deze filters.",
  changesOnlyPerson: "Alleen {name}",
  changesOnlyActor: "Alleen wijzigingen door {name}",
  changesStatTotal: "Wijzigingen",
  changesStatContributors: "Bijdragers",
  changesStatLastActivity: "Laatste activiteit",

  // ── Member profiles (0075) ──
  navPeople: "Leden",
  profileYou: "Jij",
  profileYouTag: "(jij)",
  profileMemberSince: "Lid sinds {date}",
  profileSetNameHint:
    "Andere leden zien je als “Een lid” totdat je een naam instelt.",
  profileSetNameLink: "Stel je naam in",
  profileActivityTitle: "Activiteit",
  profileActivityCount: "{count} wijzigingen in deze periode",
  profileActivityCountOne: "1 wijziging in deze periode",
  profileActivityAria: "{count} wijzigingen op {days} actieve dagen",
  profileActivityDay: "{count} wijzigingen op {date}",
  profileActivityDayOne: "1 wijziging op {date}",
  profileActivityLess: "Minder",
  profileActivityMore: "Meer",
  profileRecentTitle: "Recente activiteit",
  profileSeeAllActivity: "Bekijk alles in geschiedenis",
  profileNoActivity: "Hier is nog niets vastgelegd.",
  profileRosterTitle: "Mensen in deze stamboom",
  profileRosterIntro:
    "Iedereen met toegang tot deze stamboom. Kies iemand om te zien waaraan diegene heeft gewerkt.",
  profileEditButton: "Profiel bewerken",
  profileStatsContributions: "Bijdragen",
  profileStatsActiveDays: "Actieve dagen",
  profileStatsBusiest: "Beste dag",
  profileIsPerson: "{member} is {person} in deze stamboom",
  profileLinkPersonButton: "Koppel mijn persoon",
  profileLinkPersonChange: "Wijzigen",
  profileLinkPersonRemove: "Koppeling verwijderen",
  profileLinkPersonTaken: "Die persoon is al gekoppeld aan een ander lid.",
  profileLinkPersonInvalid: "Die persoon is niet gevonden in deze stamboom.",
  profileLinkPersonFailed: "Opslaan is niet gelukt. Probeer het opnieuw.",
  changesBurstShow: "Toon {count} eerdere bewerkingen",
  changesBurstHide: "Verberg eerdere bewerkingen",

  digestSubject: "{tree}: {count} wijzigingen",
  digestSubjectSingle: "{tree}: één wijziging",
  digestHeadline: "Nieuw in {tree}",
  digestIntro: "Dit heeft je familie sinds de vorige samenvatting aangepast.",
  digestCounts:
    "{added} toegevoegd · {edited} bijgewerkt · {removed} verwijderd",
  digestActors: "Meest actief: {names}",
  digestMore: "…en nog {count} wijzigingen",
  digestMoreSingle: "…en nog één wijziging",
  digestRepeat: "({count}×)",
  digestChurn: "{person} werd kort toegevoegd en weer verwijderd",
  digestAiLabel: "Samengevat door AI",
  digestAiDisclaimer:
    "Deze samenvatting is door een AI-model geschreven op basis van de wijzigingen hieronder. Het model kan iets verkeerd lezen — de lijst zelf, en de stamboom, zijn leidend.",
  digestAiPreheader: "Wat er veranderd is in je stamboom, samengevat door AI.",
  digestCta: "Bekijk de hele geschiedenis",
  digestHintsLineSingle: "Vondsten vond deze week 1 nieuwe vondst.",
  digestHintsLine: "Vondsten vond deze week {count} nieuwe vondsten.",
  digestHintsCta: "Bekijk ze",
  digestUnsubscribe: "Deze e-mails uitzetten",
  digestFooter:
    "Je krijgt dit omdat je lid bent van {tree}. Wordt alleen verstuurd als er iets veranderd is.",
  digestUnsubConfirmTitle: "Samenvatting van wijzigingen uitzetten?",
  digestUnsubConfirmBody:
    "Je krijgt de samenvatting dan niet meer. Verder verandert er niets aan je account.",
  digestUnsubConfirmButton: "Ja, zet hem uit",
  digestUnsubTitle: "Samenvatting van wijzigingen uitgezet",
  digestUnsubBody:
    "Je krijgt de samenvatting van wijzigingen niet meer. Je kunt hem altijd weer aanzetten bij je accountinstellingen.",
  digestUnsubInvalidTitle: "Deze link werkt niet",
  digestUnsubInvalidBody:
    "De afmeldlink is onvolledig of aangepast. Pas de instelling aan bij je accountinstellingen.",
  accountWeeklyEmailsTitle: "E-mailupdates",
  accountDigestTitle: "Samenvatting van wijzigingen",
  accountDigestLabel: "Stuur me een samenvatting van de wijzigingen",
  accountDigestHint:
    "Eén e-mail per stamboom, zo vaak als die stamboom ze verstuurt, en alleen als er echt iets is veranderd.",
  accountDigestFailed: "Opslaan is niet gelukt. Probeer het opnieuw.",
  accountStoryLabel: "Stuur me verhalen over voorouders",
  accountStoryHint:
    "Eén kort stuk per stamboom, door AI geschreven op basis van wat er in de stamboom staat. Alleen over mensen die zijn overleden.",
  accountStoryFailed: "Opslaan is niet gelukt. Probeer het opnieuw.",

  storySubject: "{tree}: {title}",
  storyPreheader: "Een verhaal uit je stamboom, geschreven door AI.",
  storyKicker: "Een verhaal uit je stamboom",
  storyAbout: "Over {name}",
  storyCta: "Open de stamboom",
  storyUnsubscribe: "Stuur mij deze verhalen niet meer",
  storyFooter:
    "Je krijgt dit omdat je lid bent van {tree}. Eén verhaal per keer, geschreven op basis van wat er in de stamboom zelf staat.",
  storyAiLabel: "Door AI geschreven",
  storyDisclaimer:
    "Dit verhaal is door een AI-model geschreven op basis van wat er in deze stamboom staat. Details kunnen niet kloppen, of er wordt een verband gelegd dat niemand heeft vastgelegd — de stamboom zelf is leidend, niet deze e-mail.",
  storyUnsubConfirmTitle: "Verhalen over voorouders uitzetten?",
  storyUnsubConfirmBody:
    "Je krijgt de verhalen over voorouders dan niet meer. Je samenvatting van de wijzigingen en de rest van je account blijven zoals ze zijn.",
  storyUnsubConfirmButton: "Ja, zet ze uit",
  storyUnsubTitle: "Verhalen over voorouders uitgezet",
  storyUnsubBody:
    "Je krijgt de verhalen niet meer. Je kunt ze altijd weer aanzetten bij je accountinstellingen.",

  aiPanelTitle: "Vraag de AI",
  aiClose: "Sluit het AI-paneel",
  aiIntro:
    "Vraag iets over iedereen in deze stamboom — hoe twee mensen familie van elkaar zijn, waar iemand vandaan kwam, wat een familie in een bepaald decennium deed. De antwoorden komen uit de stamboom zelf, dus probeer eens:",
  aiExampleOne: "Hoe ben ik familie van de oudste persoon in deze stamboom?",
  aiExampleTwo: "Wie is er in Winterswijk geboren?",
  aiExampleThree: "Wat weten we over mijn overgrootmoeder?",
  aiViewerNotice:
    "Je hebt alleen leestoegang tot deze stamboom, dus de assistent kan wel dingen opzoeken maar geen wijzigingen voorstellen.",
  aiInputPlaceholder: "Stel een vraag over deze familie…",
  aiSend: "Vraag",
  aiThinking: "Bezig met lezen in de stamboom…",
  aiThinkingShort: "…",
  aiDisclaimer: "AI kan het mis hebben. Controleer wat belangrijk is.",
  aiOpenRecords: "Akten",
  aiModeMenuLabel: "Werkwijze",
  aiModeSessionNote:
    "Je werkwijze voor het beoordelen van akten — suggesties in de chat vragen altijd eerst om bevestiging.",
  aiTreeSettingsSummary: "Instellingen voor de hele stamboom",
  aiProposalTitle: "Voorgestelde wijziging",
  aiConfirm: "Doorvoeren",
  aiDismiss: "Deze niet",
  aiApplied: "Opgeslagen. Je kunt dit terugdraaien via de geschiedenis.",
  aiDismissed: "Afgewezen — er is niets veranderd.",
  aiFailed: "Dat lukte niet. Probeer het zo nog eens.",
  aiRefusal:
    "De assistent wilde hier geen antwoord op geven. Probeer het eens anders te vragen.",
  aiRateLimited:
    "Dat zijn veel vragen tegelijk. Wacht een minuutje en probeer het opnieuw.",
  aiDailyLimit:
    "Je hebt de limiet voor vandaag bereikt. Morgen kun je weer verder.",
  aiNotConfigured:
    "De assistent is op deze installatie nog niet ingesteld. Vraag het de eigenaar van de stamboom.",
  aiForbidden: "Je hebt geen toegang tot deze stamboom.",
  aiSignedOut: "Je bent uitgelogd. Herlaad de pagina en log opnieuw in.",
  relKindPartner: "Partners",
  relKindParentChild: "Ouder en kind",
  relKindLivesWith: "Samenwonend",
  relKindOther: "Anders",
  fieldPlaceholder: "N.N. plaatshouder",
  fieldPrivacy: "Privacy",
  fieldPhoto: "Foto",
  fieldMarried: "Huwelijk",
  fieldRelationEnded: "Beëindigd",
  fieldKind: "Soort",
  fieldPersonOne: "Persoon",
  fieldPersonTwo: "Gekoppeld aan",
  fieldLinkedPerson: "Persoon",
  fieldLinkedRelation: "Gekoppelde relatie",

  // ── Akten: scans, externe zoekopdrachten, AI-instellingen ──
  navPhotos: "Foto’s",
  photosMine: "Mijn foto’s",
  photosPortraits: "3D-portretten",
  navRecords: "Akten",
  navResearch: "Onderzoek",
  drawerScanRecord: "Scan een akte voor deze persoon",
  drawerFindRecords: "Zoek akten voor deze persoon",

  recOverlayTitle: "Akten",
  recPageTitle: "Akten",
  recPageIntro:
    "Fotografeer een akte en laat de assistent hem lezen, of laat hem in de Nederlandse archieven zoeken naar iemand die is overleden. Wat hij vindt is een voorstel: jij bepaalt wat er in de stamboom komt, en alles wat wordt weggeschreven kun je terugdraaien via de geschiedenis.",

  // Een scan uploaden
  recUploadTitle: "Scan een akte",
  recUploadHelp:
    "Een geboorte-, huwelijks- of overlijdensakte, een bladzijde uit een doopboek, een foto van een document in het archief. JPEG, PNG of WebP.",
  recChooseFile: "Kies een afbeelding",
  recUploading: "Uploaden…",
  recExtracting: "De akte wordt gelezen…",
  recExtractingHint: "Dit duurt een paar seconden.",
  recBadType: "Dat bestand is geen afbeelding. Gebruik JPEG, PNG of WebP.",
  recTooLarge:
    "Die afbeelding is na verkleinen nog te groot. Snijd hem bij tot de akte zelf en probeer het opnieuw.",
  recExtractFailed: "Dat lukte niet. Probeer het zo nog eens.",
  recScanUnreadable: "De scan kon niet worden geopend. Upload hem opnieuw.",
  recRefusal:
    "De assistent wilde deze niet lezen. Als het een gewone akte is, probeer dan een scherpere foto.",
  recRateLimited:
    "Dat zijn veel akten achter elkaar. Wacht een minuut en probeer opnieuw.",
  recDailyLimit:
    "Je hebt de daglimiet voor het lezen van akten bereikt. Morgen kan het weer.",
  recScanAlt: "De gescande akte",

  // Buiten de stamboom zoeken
  recSearchTitle: "Zoek akten over {name}",
  recSearchHelp:
    "De assistent doorzoekt de archieven die je toestaat, beoordeelt wat er terugkomt en laat alleen zien wat volgens hem over de juiste persoon gaat. Er wordt nooit gezocht naar iemand die nog leeft.",
  recSearchButton: "Zoek in de archieven",
  recSearching: "Zoeken…",
  recSearchingHint:
    "Er gaan vaak meerdere zoekopdrachten aan één antwoord vooraf.",
  recNothingFound:
    "Er kwam niets naar boven dat duidelijk over deze persoon ging.",
  recLivingPerson:
    "Er wordt alleen gezocht naar mensen die als overleden zijn vastgelegd. Van niemand die leeft gaat de naam naar een dienst buiten de app.",
  recNoProviders:
    "Voor deze stamboom staat geen enkele zoekdienst aan. Een eigenaar of beheerder kan ze aanzetten bij de AI-instellingen.",

  // Het beoordeelscherm
  recFoundVia: "Gevonden via {provider}",
  recOpenAtProvider: "Open het origineel",
  recViewScan: "Bekijk de originele scan",
  recShowTranscript: "Toon de transcriptie",
  recHideTranscript: "Verberg de transcriptie",
  recModeLabel: "Hoe wijzigingen worden toegepast",
  recQueue: "Te beoordelen akten",
  recNowReviewing: "Nu in beoordeling",
  recHintApplyNote:
    "Toepassen voegt de gegevens uit deze akte toe aan je stamboom en markeert de vondst als geaccepteerd. Opzijleggen laat de vondst in je nieuwe vondsten staan.",
  recDismissPlan: "Leg deze akte opzij",
  recReviewDialogTitle: "Document beoordelen",
  recReviewResumeOne: "1 document wacht op beoordeling",
  recReviewResumeMany: "{count} documenten wachten op beoordeling",
  recReviewResume: "Verder met beoordelen",
  findsRecordUnavailable: "Dit document of deze persoon is niet meer beschikbaar voor beoordeling.",
  findsSources: "{count} bronnen",
  findsRelatedRecords: "Verwante documenten",
  findsFactRecorded: "Al vastgelegd",
  findsFactNew: "Nieuwe informatie",
  findsFactConflict: "Wijkt af van de stamboom",
  recResolveLoading: "De akte wordt opgehaald uit het archief…",
  recResolveRetry: "Probeer opnieuw",
  recBackToPerson: "Terug naar {name}",
  recCreateNew: "Als nieuwe persoon toevoegen",
  recSkip: "Deze persoon overslaan",
  recDeceased: "Overleden",
  recConflicts: "De stamboom zegt hier iets anders",
  recConflictsHelp:
    "Hier verandert niets tenzij je het aanvinkt. Een transcriptie is één lezing van een document; wat er al staat kan beter zijn.",
  recRelations: "Relaties",
  recRelationParent: "{child} is een kind van {parent}",
  recRelationPartner: "{one} en {two} zijn partners",
  recEvents: "Levensgebeurtenissen",
  recSource: "Bron",
  recSourceHelp:
    "Wordt vastgelegd bij iedereen die in deze akte voorkomt, zodat de volgende lezer ziet waar het vandaan komt.",
  recSourceTitle: "Titel",
  recSourceCitation: "Bronvermelding",
  recSourceUrl: "Link",
  recSourceWrite: "Bewaar deze bron en verwijs ernaar",
  recApply: "Pas er {count} toe",
  recApplyHint:
    "Opgeslagen via je eigen account, en terug te draaien via de geschiedenis.",
  recPrevious: "Vorige",
  recNext: "Volgende",
  recStepOf: "{step} van {total}",
  recApplying: "Bezig met toepassen…",
  recAppliedTitle: "Klaar",
  recSummaryCounts:
    "{applied} toegepast, {skipped} overgeslagen, {failed} mislukt.",
  recSourceNotUndoable:
    "Personen, relaties en gebeurtenissen kun je terugdraaien via de geschiedenis. De bronregel niet — die verwijder je met de hand als je van gedachten verandert.",
  recOpenHistory: "Open de geschiedenis",
  recResultPersonCreate: "{name} toegevoegd",
  recResultPersonMatch: "{name} herkend",
  recResultFields: "Gegevens aangevuld bij {name}",
  recResultRelation: "{name} gekoppeld",
  recResultEvent: "Gebeurtenis bij {name}",
  recResultSource: "Bron en verwijzingen",

  // Soorten akten
  recTypeBirth: "Geboorteakte",
  recTypeBaptism: "Doopinschrijving",
  recTypeMarriage: "Huwelijksakte",
  recTypeMarriageBanns: "Huwelijksafkondiging",
  recTypeDeath: "Overlijdensakte",
  recTypeBurial: "Begraafinschrijving",
  recTypeCensus: "Volkstelling",
  recTypeResidence: "Bevolkingsregister",
  recTypeMilitary: "Militieregister",
  recTypeNotarial: "Notariële akte",
  recTypeOther: "Akte",

  // Rollen op een akte
  recRoleSubject: "hoofdpersoon",
  recRoleChild: "kind",
  recRoleFather: "vader",
  recRoleMother: "moeder",
  recRoleBride: "bruid",
  recRoleGroom: "bruidegom",
  recRolePartner: "partner",
  recRoleDeceased: "overledene",
  recRoleWitness: "getuige",
  recRoleInformant: "aangever",
  recRoleOther: "ook genoemd",

  recConfidenceHigh: "goed leesbaar",
  recConfidenceMedium: "leesbaar",
  recConfidenceLow: "moeilijk leesbaar",

  // Waarom de app denkt dat het dezelfde persoon is
  recWhyNameExact: "zelfde naam",
  recWhySurname: "zelfde achternaam",
  recWhyFirstName: "zelfde voornaam",
  recWhyFirstNamePrefix: "vergelijkbare voornaam",
  recWhyBirthYearExact: "zelfde geboortejaar",
  recWhyBirthYearClose: "geboortejaar scheelt hooguit twee",
  recWhyDeathYearExact: "zelfde sterfjaar",
  recWhyDeathYearClose: "sterfjaar scheelt hooguit twee",
  recWhyBirthPlace: "zelfde geboorteplaats",
  recWhyDeathPlace: "zelfde plaats van overlijden",

  // Toestemmingsmodi — genoemd naar wat mensen al kennen
  recModeConfirmEach: "Vraag het elke keer",
  recModeConfirmEachLike: "zoals handmatig goedkeuren",
  recModeConfirmEachDesc:
    "Elke persoon, koppeling en gebeurtenis krijg je stuk voor stuk voorgelegd.",
  recModeReview: "Nakijken, dan toepassen",
  recModeReviewLike: "zoals plan-modus",
  recModeReviewDesc:
    "De hele akte staat als lijst voor je; één knop past toe wat je hebt laten staan.",
  recModeAuto: "Automatisch toepassen",
  recModeAutoLike: "zoals toestemming overslaan",
  recModeAutoDesc:
    "Wat onmiskenbaar is wordt meteen toegepast; wat twijfelachtig is wacht nog steeds op jou.",
  recModeAutoCount: "{count} waren duidelijk genoeg om vanzelf toe te passen.",

  // Diensten
  recProviderOpenarch: "Open Archieven",
  recProviderWikitree: "WikiTree",
  recProviderWebsearch: "Zoeken op het web",
  recProviderScan: "een scan",
  recProviderOpenarchDesc:
    "De geïndexeerde registers van de Nederlandse archieven — geboorte, huwelijk en overlijden vanaf 1811, en daarvoor de kerkboeken.",
  recProviderWikitreeDesc:
    "Profielen van andere onderzoekers. Handig als spoor en als link, nooit als bewijs op zichzelf.",
  recProviderWebsearchDesc:
    "Een zoekopdracht op genealogiesites. Staat standaard uit: hij stuurt een naam naar een gewone zoekmachine in plaats van naar een archiefindex.",
  recProviderNoKey: "geen sleutel ingesteld op deze installatie",

  // AI-instellingen — nu het menu bij de chat, geen aparte pagina
  recSettingsModeTitle: "Wijzigingen toepassen",
  recSettingsModeDesc:
    "Waar elke beoordeling begint. Het werkt zoals de toestemmingsmodi in Claude Code.",
  recSettingsAutoWarnLabel: "Lees dit eerst",
  recSettingsAutoWarnBody:
    "Automatisch toepassen gebeurt nog steeds via het account van degene die beoordeelt, met diens rechten, en elke wijziging komt in de geschiedenis te staan waar je hem terug kunt draaien. Alleen het onmiskenbare telt mee: een zekere match zonder iets te overschrijven, of iemand die de stamboom nog nooit heeft gezien.",
  recSettingsCeiling:
    "Dit is het beginpunt én het uiterste. Wie beoordeelt kan altijd overstappen op iets voorzichtigers voor de eigen sessie; op iets minder voorzichtigs kan niemand overstappen.",
  recSettingsProvidersTitle: "Waar er gezocht mag worden",
  recSettingsProvidersDesc:
    'Alleen gebruikt door "zoek akten", en alleen voor iemand die als overleden is vastgelegd.',
  recSettingsPrivacyNote:
    "Een zoekopdracht stuurt een naam, een globaal jaartal en een plaats naar de dienst die je toestaat. Levende familieleden gaan nooit mee — ze worden er niet achteraf uitgefilterd, ze worden niet eens verzameld.",
  recSettingsSaved: "Opgeslagen.",
  recSettingsFailed: "Kon niet opslaan. Probeer het opnieuw.",

  // Vondsten — de nachtelijke achtergrondscan en de plekken waar die verschijnt
  findsSectionTitle: "Vondsten",
  findsInboxTitle: "Nieuwe vondsten",
  findsInboxIntro:
    "'s Nachts gevonden door naam en geboortejaar van iedere persoon te vergelijken met de Nederlandse archiefindexen op Open Archieven. Er wordt niets aan je stamboom toegevoegd totdat je een akte zelf beoordeelt en goedkeurt.",
  findsHowToReadTitle: "Zo lees je deze matches",
  findsConfidenceStrong: "Sterke match",
  findsConfidenceGood: "Goede match",
  findsConfidencePossible: "Mogelijke match",
  findsConfidenceWeak: "Zwakke match",
  findsConfidenceStrongHint:
    "Naam, geboortejaar én een plaats die al in je stamboom staat komen overeen.",
  findsConfidenceGoodHint:
    "Naam en geboortejaar komen overeen in een akte van de burgerlijke stand of een kerkregister.",
  findsConfidencePossibleHint:
    "Alleen naam en geboortejaar komen overeen — controleer de akte zelf.",
  findsConfidenceWeakHint:
    "Een veelvoorkomende naam met veel treffers en geen plaats om ze uit elkaar te houden. Wees voorzichtig.",
  findsViewOriginal: "Bekijk de originele akte",
  findsBornYear: "geb. {year}",
  findsGroupCount: "{count} vondsten",
  findsGroupCountOne: "1 vondst",
  findsWeakGroup: "{count} zwakke matches (veelvoorkomende naam)",
  findsSameRecordAs: "Dezelfde archiefakte kwam ook overeen met {name}",
  findsEmpty: "Geen nieuwe vondsten op dit moment. De archieven worden elke nacht opnieuw doorzocht.",
  findsReview: "Beoordeel",
  findsDismiss: "Negeer",
  findsResolveFailed: "Kon deze akte nu niet openen. Probeer het zo weer.",
  findsAlreadyHandled:
    "Deze vondst is al behandeld — iemand heeft hem geaccepteerd of afgewezen.",
  findsCountBadge: "{count} nieuwe vondsten",
  findsInReview: "In beoordeling",
  findsJumpToReview: "Ga naar beoordeling",
  findsDecidedTitle: "Eerder beoordeeld",
  findsDecidedEmpty: "Nog geen beslissingen.",
  findsDecidedAccepted: "Geaccepteerd",
  findsDecidedDismissed: "Genegeerd",
  findsRestore: "Zet terug",
  findsRestoreFailed: "Kon deze vondst niet terugzetten. Probeer het zo weer.",
  findsDecidedLoadFailed: "Kon eerder beoordeelde vondsten niet laden.",
  findsExplainLabel: "Waarom dit zou kunnen passen",
  findsExplainHint:
    "Door AI geschreven op basis van deze stamboom en de indexvermelding van het archief. Controleer het altijd in het originele document.",
  aiHintsToggleLabel: "Vondsten — nachtelijke achtergrondzoektocht",
  aiHintsToggleHelp:
    "Elke nacht zoekt Vondsten naar archiefakten over mensen die als overleden zijn vastgelegd. Alleen hun naam en geboortejaar worden verstuurd.",

  // ── Weerzien ────────────────────────────────────────────────────────
  reunionMeet: "Weerzien met {name}",
  reunionMeetShort: "Weerzien",
  reunionRibbon:
    "AI-vertolking — mengt de vastgelegde familiegegevens met verbeelding van die tijd",
  reunionInterstitialEyebrow: "Voordat u binnenstapt",
  reunionInterstitialBody:
    "Dit is een AI-vertolking, niet {name} zelf. Alles wat de familie over hen heeft vastgelegd geldt als feit en wordt onveranderd herhaald. De kleine alledaagse details ertussen — een geur, een wandeling, het weer — zijn verbeeld vanuit hun tijd en plaats. Niets van dit gesprek wordt bewaard.",
  reunionInterstitialShort:
    "Een AI-vertolking, opgebouwd uit wat de familie vastlegde. Vastgelegde feiten blijven staan; de alledaagse details eromheen zijn verbeeld. Er wordt niets bewaard.",
  reunionInterstitialEnter: "Stap binnen",
  reunionInterstitialCancel: "Nu even niet",
  reunionTitleCard: "{name}",
  reunionTranscriptLabel: "Gesprek",
  reunionTranscriptShow: "Gesprek",
  reunionTranscriptHide: "Gesprek sluiten",
  reunionComposerPlaceholder: "Zeg iets tegen {name}…",
  reunionSend: "Zeg het",
  reunionSending: "…",
  reunionClose: "Afscheid nemen",
  reunionThin:
    "Er is nog te weinig vastgelegd om {name} tot leven te brengen. Voeg eerst notities, foto's of akten toe — hoe meer de familie opschrijft, hoe meer er te vertellen valt.",
  reunionThinAddNotes: "Naar hun pagina",
  reunionThinFindRecords: "Akten zoeken",
  reunionRefusal:
    "Daar kan de vertolking niet in meegaan. Probeer iets anders te vragen.",
  reunionEnded: "Het portret is weer stil.",
  reunionRateLimited: "Even rustig aan — dat was veel tegelijk.",
  reunionDailyLimit: "Voor vandaag is het genoeg. Kom morgen terug.",
  reunionDisabled: "Weerzien staat uit voor deze stamboom.",
  reunionNotEligible: "Weerzien is alleen voor mensen die als overleden zijn vastgelegd.",
  reunionNotFound: "Die persoon staat niet in deze stamboom.",
  reunionFailed: "Er ging iets mis. Probeer het opnieuw.",
  reunionSignedOut: "U bent uitgelogd. Log opnieuw in om verder te gaan.",
  reunionNotConfigured: "De AI is niet ingesteld op deze installatie.",
  reunionRetry: "Opnieuw proberen",
  // Stem (fase B)
  reunionMute: "Stem uitzetten",
  reunionUnmute: "Laat ze spreken",
  // Bewegend portret (fase C)
  reunionStreamStarting: "Het portret wordt gewekt…",
  reunionStreamEnded: "Het portret rust nu.",
  reunionStreamFailed: "Het bewegende portret is niet beschikbaar — de foto blijft stil.",
  reunionModelFailed: "Het 3D-portret kon niet laden — de foto blijft staan.",
  // Kleur (fase D)
  photoInColor: "In kleur",
  photoOriginal: "Origineel",
  photoAiColorBadge: "AI-kleur",
  photoColorize: "Inkleuren",
  photoColorizing: "Bezig met inkleuren…",
  photoColorizeFailed: "Deze foto kon niet worden ingekleurd. Probeer het later opnieuw.",
  photoColorizeTimeout:
    "Het inkleuren duurt ongewoon lang. Er is niets gewijzigd — probeer het opnieuw.",
  photoColorizeDisabled: "Inkleuren staat uit voor deze stamboom.",
  // Weerzien-instellingen — het beheerdersdeel van het moduspopup
  recReunionGroup: "Weerzien",
  recReunionEnable: "Laat leden spreken met iemand die is overleden",
  recReunionEnableHelp:
    "Opent een vertolking op basis van wat deze stamboom over hen vastlegt. Alleen voor mensen die als overleden zijn vastgelegd; levende familieleden worden nooit genoemd.",
  recReunionVoiceTitle: "Stem",
  recReunionVoiceOff: "Geen stem — alleen tekst",
  recReunionVoiceBrowser: "De eigen stem van de browser (gratis, blijft op het apparaat)",
  recReunionVoiceElevenlabs: "ElevenLabs (mooier, stuurt de antwoordtekst naar hen)",
  recReunionFaceTitle: "Het gezicht",
  recReunionFacePortrait: "Levend portret (gratis, blijft op het apparaat)",
  recReunionFaceStream: "Bewegend portret (D-ID — stuurt de foto naar hen)",
  recReunionFaceModel3d: "3D-portret (gratis, voor personen met een gegenereerd hoofd)",
  recColorizeLabel: "Zwart-witfoto's inkleuren",
  recColorizeHelp:
    "Stuurt de foto één keer naar Replicate en bewaart het resultaat. Het origineel wordt nooit gewijzigd of vervangen.",
  recReunionExternalNote:
    "De laatste drie sturen iets buiten deze app en kosten geld per gebruik. Al het andere draait hier.",

  // Weerzien fase E — de sectie van de genereer-laag in het paneel.
  model3dSectionTitle: "3D-portret",
  model3dGenerate: "Genereer 3D-portret",
  model3dRegenerate: "Opnieuw genereren",
  model3dRetry: "Opnieuw proberen",
  model3dQueued: "Staat in de wachtrij voor een vrije GPU…",
  model3dProcessing: "Het gezicht wordt opgebouwd…",
  model3dElapsed: "≈ {n} min",
  model3dActive: "3D-portret actief",
  model3dViewInReunion: "Bekijk in Weerzien",
  model3dRegenerateWarning:
    "Opnieuw genereren haalt het huidige hoofd offline totdat het nieuwe klaar is.",
  model3dRegenFailedKept:
    "De laatste keer opnieuw genereren is mislukt — het vorige hoofd is bewaard.",
  model3dChoosePhotoTitle: "Kies een foto",
  model3dChoosePhotoHint: "Het 3D-portret wordt van deze foto gebouwd.",
  model3dRegenerateTitle: "3D-portret opnieuw genereren?",
  model3dDialogGenerate: "Genereer",
  model3dCaption: "Duurt een paar minuten.",
  model3dErrorForbidden: "Alleen een eigenaar of beheerder van de stamboom kan 3D-portretten genereren.",
  model3dErrorUnauthorized: "Je sessie is verlopen. Log opnieuw in om een 3D-portret te genereren.",
  model3dErrorNoPhoto: "Deze persoon heeft nog geen foto in de galerij — voeg er eerst een toe.",
  model3dErrorAlreadyRunning: "Er wordt al een 3D-portret gegenereerd.",
  model3dErrorRateLimited: "Te veel pogingen — probeer het over een minuutje opnieuw.",
  model3dErrorNotConfigured: "3D-generatie is nog niet ingesteld op deze installatie.",
  model3dErrorDisabled: "3D-portretten staan uit voor deze stamboom.",
  model3dErrorNoFace:
    "Er is geen duidelijk gezicht gevonden in de foto — probeer een andere eerste foto.",
  model3dErrorQualityGate: "Het resultaat voldeed niet aan de kwaliteitseis.",
  model3dErrorGenerationFailed: "Genereren is mislukt. Probeer het opnieuw.",
  model3dErrorGeneric: "Er ging iets mis. Probeer het opnieuw.",
};

export type TranslationKey = keyof typeof en;
export type TranslationFn = (
  key: TranslationKey,
  vars?: Record<string, string | number>
) => string;

function interpolate(
  str: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

export const translations: Record<Locale, TranslationDict> = { nl, en, pl };

export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  return interpolate(translations[locale][key], vars);
}
