export type Locale = "nl" | "en";

// English is the canonical shape — Dutch must have exactly the same keys.
const en = {
  // Meta
  appName: "Family Tree",
  appDescription: "Interactive, multi-tenant family tree",

  // Language switcher
  switchLang: "English",

  // Header / nav
  navBackToTrees: "← trees",
  navMembers: "Members",
  navTrash: "Trash",
  navPrivacy: "Privacy",

  // Trees list page
  yourTrees: "Your trees",
  importHzb: "Import .hzb",
  signOut: "Sign out",
  noTreesYetBefore: "You don't have any trees yet. Import one via the CLI in",

  // Account menu / page
  accountMenu: "Account menu",
  signedIn: "Signed in",
  language: "Language",
  account: "Account",
  accountIntro: "Your account details, language, and session.",
  profile: "Profile",
  session: "Session",
  signedInWithEmail: "Signed in with email",
  signedInWithGoogle: "Signed in with Google",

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
  importedLine: "Imported {persons} persons and {relations} relations in {seconds} s.",
  orphanSkipped: "({n} orphan relations skipped.)",
  redirecting: "Redirecting…",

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
  nothingInTrash: "Nothing here. Deleted persons appear here so you can restore them.",
  restore: "Restore",
  restoring: "Restoring…",
  deleted: "Deleted",
  relationSingular: "relation",
  relationPlural: "relations",
  saved: "saved",
  restoredOk: "Restored \"{name}\".",
  restoredWithSkipped: "Restored \"{name}\" but {n} {relations} skipped (the other endpoint no longer exists).",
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
  notOwnerMsg: "Only the tree owner can manage members and invites. Your current role:",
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
  createInviteLink: "Create an invite link",
  roleLabel: "Role",
  viewerDescription: "Can see the tree",
  editorDescription: "Can see and edit",
  adminDescription: "Can edit and manage privacy",
  creating: "Creating…",
  createLink: "Create link",
  shareLinkExpires: "Share this link — it expires in 14 days.",
  copied: "Copied",
  copy: "Copy",
  pendingInvites: "Pending invites ({count})",
  none: "None.",
  copyLink: "Copy link",
  revoke: "Revoke",
  expired: "expired",
  acceptedInvites: "Accepted ({count})",
  acceptedAt: "accepted {date}",

  // Privacy settings page
  privacySettingsTitle: "Privacy — hidden persons",
  privacySettingsIntro:
    "People on this list are hidden from everyone who opens the tree, except owners and admins who turn on “Show hidden” in the tree view. Unhiding brings them back for everyone.",
  noHiddenPersons: "No hidden persons yet. Use the checkbox in a person's edit drawer to hide them.",
  hiddenPersonsCount: "Hidden persons ({count})",
  unhide: "Unhide",
  working: "Working…",

  // Invite landing page
  familyTreeInvite: "Family tree invite",
  invalidInvite: "This invite link isn't valid or has already expired.",
  goToYourTrees: "Go to your trees",
  inviteAlreadyUsed: "This invite has already been used.",
  openTree: "Open \"{name}\"",
  inviteExpired: "This invite has expired. Ask the owner for a new one.",
  youveBeenInvitedTo: "You've been invited to",
  youllJoinAs: "You'll join as",
  signInToAccept: "Sign in to accept",
  createAccountAndAccept: "Create account & accept",
  signedInAs: "Signed in as {email}.",
  switchAccount: "Switch account",
  joiningInvite: "Joining…",
  acceptInvite: "Accept invite",

  // Login page
  createAnAccount: "Create an account",
  signInToContinue: "Sign in to continue",
  emailLabel: "Email",
  passwordLabel: "Password",
  confirmPasswordLabel: "Confirm password",
  showPassword: "Show",
  hidePassword: "Hide",
  passwordsDontMatch: "Passwords don't match.",
  createAccount: "Create account",
  signIn: "Sign in",
  continueWithGoogle: "Continue with Google",
  orDivider: "or",
  alreadyHaveAccount: "Already have an account? Sign in",
  needAnAccount: "Need an account? Sign up",

  // PersonDrawer — header
  unnamed: "(unnamed)",
  genderLabel: "Gender",
  genderMale: "Male",
  genderFemale: "Female",
  genderUnknown: "Unknown",

  // PersonDrawer — read view labels
  fullName: "Full name",
  firstName: "First",
  middleName: "Middle",
  surname: "Surname",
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
  eventDivorce: "Divorce",
  eventWitnessBaptism: "Baptism witness",
  eventAlias: "Alias",
  eventOrigin: "Origin",
  eventOther: "Event",
  primaryBadge: "primary",
  // Life events — edit / add / delete affordances
  editEventTitle: "Edit event",
  deleteEventTitle: "Delete event",
  addEvent: "+ Add event",
  noEventsYet: "No life events yet.",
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
  loading: "Loading…",
  status: "Status",
  notes: "Notes",
  statusLiving: "Living",
  statusDeceased: "Deceased",
  statusUnknown: "Unknown",
  placeholderNotice: "Flagged as N.N. placeholder — hidden from the visual tree.",
  edit: "Edit",

  // PersonDrawer — edit form
  updating: "Updating…",
  update: "Update",
  cancel: "Cancel",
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
  relationsSection: "Relations",
  done: "Done",
  parentsLabel: "Parents",
  partnersLabel: "Partners",
  childrenLabel: "Children ({count})",
  noRelations: "None",
  addParent: "Add parent…",
  addPartner: "Add partner…",
  addChild: "Add child…",

  // PersonPicker
  typeAName: "Type a name…",
  noMatchCreate: "No match — create new",
  genderForNew: "Gender for new person",
  createNew: "+ Create \"{name}\"",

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
  zoomHint: "Fit all (0) · Reset zoom (1) · Zoom (+/−)",
  loadingTree: "Loading tree…",
  computingLayout: "Computing layout…",
} as const;

type TranslationDict = { [K in keyof typeof en]: string };

const nl: TranslationDict = {
  // Meta
  appName: "Stamboom",
  appDescription: "Interactieve, multi-gebruiker stamboom",

  // Language switcher
  switchLang: "Nederlands",

  // Header / nav
  navBackToTrees: "← bomen",
  navMembers: "Leden",
  navTrash: "Prullenbak",
  navPrivacy: "Privacy",

  // Trees list page
  yourTrees: "Uw bomen",
  importHzb: "Importeer .hzb",
  signOut: "Uitloggen",
  noTreesYetBefore: "U heeft nog geen bomen. Importeer er een via de CLI in",

  // Account menu / page
  accountMenu: "Accountmenu",
  signedIn: "Ingelogd",
  language: "Taal",
  account: "Account",
  accountIntro: "Uw accountgegevens, taal en sessie.",
  profile: "Profiel",
  session: "Sessie",
  signedInWithEmail: "Ingelogd met e-mail",
  signedInWithGoogle: "Ingelogd met Google",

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
  importedLine: "Geïmporteerd {persons} personen en {relations} relaties in {seconds} s.",
  orphanSkipped: "({n} verweesde relaties overgeslagen.)",
  redirecting: "Doorverwijzen…",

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
  nothingInTrash: "Niets hier. Verwijderde personen verschijnen hier zodat u ze kunt herstellen.",
  restore: "Herstellen",
  restoring: "Herstellen…",
  deleted: "Verwijderd",
  relationSingular: "relatie",
  relationPlural: "relaties",
  saved: "opgeslagen",
  restoredOk: "Hersteld \"{name}\".",
  restoredWithSkipped:
    "Hersteld \"{name}\" maar {n} {relations} overgeslagen (het andere eindpunt bestaat niet meer).",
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
  deletedSelectedPartial: "{deleted} verwijderd, {failed} kon niet verwijderd worden.",
  restoredCountOk: "{count} hersteld uit de prullenbak.",
  restoredAllWithSkipped:
    "{restored} hersteld, maar {skipped} relaties konden niet opnieuw worden gekoppeld ({relations}).",
  restoredAllPartial: "{restored} hersteld, {failed} kon niet hersteld worden.",

  // Members page
  members: "Leden",
  notOwnerMsg:
    "Alleen de boomeigenaar kan leden en uitnodigingen beheren. Uw huidige rol:",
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
  createInviteLink: "Maak een uitnodigingslink",
  roleLabel: "Rol",
  viewerDescription: "Kan de boom zien",
  editorDescription: "Kan de boom zien en bewerken",
  adminDescription: "Kan bewerken en privacy beheren",
  creating: "Aanmaken…",
  createLink: "Maak link",
  shareLinkExpires: "Deel deze link — verloopt over 14 dagen.",
  copied: "Gekopieerd",
  copy: "Kopieer",
  pendingInvites: "Openstaande uitnodigingen ({count})",
  none: "Geen.",
  copyLink: "Kopieer link",
  revoke: "Intrekken",
  expired: "verlopen",
  acceptedInvites: "Geaccepteerd ({count})",
  acceptedAt: "geaccepteerd {date}",

  // Privacy settings page
  privacySettingsTitle: "Privacy — verborgen personen",
  privacySettingsIntro:
    "Personen op deze lijst zijn verborgen voor iedereen die de boom opent, behalve eigenaren en beheerders die “Toon verborgen” aanzetten in het boomvenster. Zichtbaar maken toont ze weer voor iedereen.",
  noHiddenPersons:
    "Nog geen verborgen personen. Gebruik het vinkje in het bewerkingspaneel van een persoon om ze te verbergen.",
  hiddenPersonsCount: "Verborgen personen ({count})",
  unhide: "Zichtbaar maken",
  working: "Bezig…",

  // Invite landing page
  familyTreeInvite: "Stamboom uitnodiging",
  invalidInvite: "Deze uitnodigingslink is ongeldig of al verlopen.",
  goToYourTrees: "Ga naar uw bomen",
  inviteAlreadyUsed: "Deze uitnodiging is al gebruikt.",
  openTree: "Open \"{name}\"",
  inviteExpired: "Deze uitnodiging is verlopen. Vraag de eigenaar om een nieuwe.",
  youveBeenInvitedTo: "U bent uitgenodigd voor",
  youllJoinAs: "U wordt lid als",
  signInToAccept: "Inloggen om te accepteren",
  createAccountAndAccept: "Account aanmaken & accepteren",
  signedInAs: "Ingelogd als {email}.",
  switchAccount: "Wissel van account",
  joiningInvite: "Aanmelden…",
  acceptInvite: "Uitnodiging accepteren",

  // Login page
  createAnAccount: "Account aanmaken",
  signInToContinue: "Inloggen om door te gaan",
  emailLabel: "E-mail",
  passwordLabel: "Wachtwoord",
  confirmPasswordLabel: "Wachtwoord bevestigen",
  showPassword: "Tonen",
  hidePassword: "Verbergen",
  passwordsDontMatch: "Wachtwoorden komen niet overeen.",
  createAccount: "Account aanmaken",
  signIn: "Inloggen",
  continueWithGoogle: "Doorgaan met Google",
  orDivider: "of",
  alreadyHaveAccount: "Heb je al een account? Inloggen",
  needAnAccount: "Geen account? Registreren",

  // PersonDrawer — header
  unnamed: "(naamloos)",
  genderLabel: "Geslacht",
  genderMale: "Man",
  genderFemale: "Vrouw",
  genderUnknown: "Onbekend",

  // PersonDrawer — read view labels
  fullName: "Volledige naam",
  firstName: "Voornaam",
  middleName: "Tussenvoegsel",
  surname: "Achternaam",
  nickname: "Bijnaam",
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
  eventDivorce: "Scheiding",
  eventWitnessBaptism: "Doopgetuige",
  eventAlias: "Alias",
  eventOrigin: "Herkomst",
  eventOther: "Gebeurtenis",
  primaryBadge: "primair",
  // Life events — bewerken / toevoegen / verwijderen
  editEventTitle: "Gebeurtenis bewerken",
  deleteEventTitle: "Gebeurtenis verwijderen",
  addEvent: "+ Gebeurtenis toevoegen",
  noEventsYet: "Nog geen gebeurtenissen.",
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
  loading: "Laden…",
  status: "Status",
  notes: "Notities",
  statusLiving: "Levend",
  statusDeceased: "Overleden",
  statusUnknown: "Onbekend",
  placeholderNotice: "Gemarkeerd als N.N. plaatshouder — verborgen in de visuele boom.",
  edit: "Bewerken",

  // PersonDrawer — edit form
  updating: "Opslaan…",
  update: "Opslaan",
  cancel: "Annuleren",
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
  relationsSection: "Relaties",
  done: "Klaar",
  parentsLabel: "Ouders",
  partnersLabel: "Partners",
  childrenLabel: "Kinderen ({count})",
  noRelations: "Geen",
  addParent: "Voeg ouder toe…",
  addPartner: "Voeg partner toe…",
  addChild: "Voeg kind toe…",

  // PersonPicker
  typeAName: "Typ een naam…",
  noMatchCreate: "Geen overeenkomst — nieuwe aanmaken",
  genderForNew: "Geslacht voor nieuwe persoon",
  createNew: "+ Aanmaken \"{name}\"",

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
  zoomHint: "Alles passen (0) · Zoom resetten (1) · Zoom (+/−)",
  loadingTree: "Stamboom laden…",
  computingLayout: "Indeling berekenen…",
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

export const translations: Record<Locale, TranslationDict> = { nl, en };

export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  return interpolate(translations[locale][key], vars);
}
