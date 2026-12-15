/**
 * Ready-made phone tools for `useChat({ tools })`, built on Expo modules you pass in:
 *
 *   import * as Location from 'expo-location';
 *   import * as Calendar from 'expo-calendar';
 *   import * as Contacts from 'expo-contacts';
 *   const tools = createExpoDeviceTools({ Location, Calendar, Contacts });
 *
 * Every tool that touches the user's data asks first (Approve / Deny), and the phone's own
 * permission prompt comes after that. Results are sent to your backend and the AI provider.
 */
import type { AppTool, AppTools } from '../appTools';

// Loose structural types: these modules differ between Expo SDK versions (both generations work).
type Fn = (...args: any[]) => any;
type LocationModule = {
  requestForegroundPermissionsAsync: Fn;
  getCurrentPositionAsync: Fn;
  getLastKnownPositionAsync?: Fn;
  reverseGeocodeAsync?: Fn;
};
type CalendarModule = {
  // expo-calendar from SDK 56 on
  requestCalendarPermissions?: Fn;
  getCalendars?: Fn;
  listEvents?: Fn;
  getDefaultCalendarSync?: Fn;
  // earlier, and 'expo-calendar/legacy'
  requestCalendarPermissionsAsync?: Fn;
  getCalendarsAsync?: Fn;
  getEventsAsync?: Fn;
  getDefaultCalendarAsync?: Fn;
  createEventAsync?: Fn;
};
type ContactsModule = {
  requestPermissionsAsync: Fn;
  // the class-based API
  Contact?: any;
  // earlier, and 'expo-contacts/legacy'
  getContactsAsync?: Fn;
};

export type ExpoDeviceToolsOptions = {
  /** expo-location → `get_location`. */
  Location?: LocationModule;
  /** expo-calendar → `list_calendar_events`, `create_calendar_event` and `get_current_time`. */
  Calendar?: CalendarModule;
  /** expo-contacts → `search_contacts`. */
  Contacts?: ContactsModule;
  /** Ask in the chat before each tool runs. Default true. The phone's permission prompt always applies. */
  needsApproval?: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
/** '2026-12-15T17:30', in the phone's time zone: what people mean when they say "at 5:30". */
const localTime = (value: Date | string | number) => {
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};
const readTime = (value: unknown, name: string): Date => {
  const text = String(value ?? '').trim();
  // A plain date would be read as midnight in London, not here.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00` : text);
  if (!text || Number.isNaN(date.getTime())) throw new Error(`"${name}" must be a date and time like 2026-01-31T17:30.`);
  return date;
};
const today = () => `Today is ${localTime(Date.now()).slice(0, 10)}${timeZone() ? ` (${timeZone()})` : ''}.`;
const show = (value: unknown, dateOnly?: boolean) => {
  const d = readTime(value, 'start');
  const day = { weekday: 'short', month: 'short', day: 'numeric' } as const;
  return dateOnly ? d.toLocaleDateString(undefined, day) : d.toLocaleString(undefined, { ...day, hour: 'numeric', minute: '2-digit' });
};

const allow = async (request: Fn | undefined, what: string) => {
  const permission = await request?.();
  if (!permission?.granted) throw new Error(`The user has not allowed access to ${what}. They can turn it on in the phone's settings.`);
};

const TIME = { type: 'string', description: "Date and time in the user's time zone, like 2026-01-31T17:30" };
const DAY = 24 * 60 * 60 * 1000;

function locationTools(Location: LocationModule): AppTools {
  return {
    get_location: {
      description: "Get where the user is now: coordinates and, when available, the address. Use it for questions about what is nearby, local weather or directions from here.",
      parameters: { type: 'object', properties: {} },
      label: 'Your location',
      approvalMessage: 'Share your current location?',
      async execute() {
        await allow(Location.requestForegroundPermissionsAsync, 'their location');
        // Indoors a fresh fix can take forever; after a while the last known place is good enough.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const slow = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), 15_000)));
        const position =
          (await Promise.race([Location.getCurrentPositionAsync({ accuracy: 3 }), slow]).finally(() => clearTimeout(timer))) ??
          (await Location.getLastKnownPositionAsync?.());
        if (!position) throw new Error("The phone couldn't find its location. Ask the user where they are.");
        const { latitude, longitude, accuracy } = position.coords;
        let place: any;
        try {
          [place] = (await Location.reverseGeocodeAsync?.({ latitude, longitude })) ?? [];
        } catch {
          // No geocoder on this device (or on the web): the coordinates will do.
        }
        const address =
          place?.formattedAddress ?? [place?.name, place?.city ?? place?.subregion, place?.region, place?.country].filter(Boolean).join(', ');
        return {
          latitude: Number(latitude.toFixed(5)),
          longitude: Number(longitude.toFixed(5)),
          ...(typeof accuracy === 'number' ? { accuracyMeters: Math.round(accuracy) } : {}),
          ...(address ? { address } : {}),
        };
      },
    },
  };
}

function calendarTools(Calendar: CalendarModule): AppTools {
  const modern = typeof Calendar.getCalendars === 'function';
  const permit = () =>
    allow(modern ? (Calendar.requestCalendarPermissions ?? Calendar.requestCalendarPermissionsAsync) : Calendar.requestCalendarPermissionsAsync, 'the calendar');
  const calendars = async (): Promise<any[]> => (modern ? Calendar.getCalendars!('event') : Calendar.getCalendarsAsync!('event'));

  const list: AppTool<{ start: string; end: string }> = {
    // Read on every request, so the date is always today's.
    get description() {
      return `List the events in the user's calendar between two times. ${today()}`;
    },
    parameters: { type: 'object', properties: { start: TIME, end: TIME }, required: ['start', 'end'] },
    label: 'Your calendar',
    approvalMessage: ({ start, end }) => `Look at your calendar from ${show(start)} to ${show(end)}?`,
    async execute(args) {
      const start = readTime(args.start, 'start');
      let end = readTime(args.end, 'end');
      if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + DAY);
      await permit();
      const ids = (await calendars()).map((c) => c.id);
      if (!ids.length) return { events: [] };
      const found: any[] = await (modern ? Calendar.listEvents!(ids, start, end) : Calendar.getEventsAsync!(ids, start, end));
      const events = found
        .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
        .slice(0, 50)
        .map((e) => ({
          title: e.title,
          start: e.allDay ? localTime(e.startDate).slice(0, 10) : localTime(e.startDate),
          end: e.allDay ? localTime(e.endDate).slice(0, 10) : localTime(e.endDate),
          ...(e.allDay ? { allDay: true } : {}),
          ...(e.location ? { location: e.location } : {}),
        }));
      return { now: localTime(Date.now()), events, ...(found.length > events.length ? { more: found.length - events.length } : {}) };
    },
  };

  type NewEvent = { title: string; start: string; end?: string; allDay?: boolean; location?: string; notes?: string };
  const create: AppTool<NewEvent> = {
    get description() {
      return `Add an event to the user's calendar. ${today()}`;
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: TIME,
        end: { ...TIME, description: 'When it ends. One hour after the start if left out' },
        allDay: { type: 'boolean' },
        location: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['title', 'start'],
    },
    label: 'New calendar event',
    approvalMessage: ({ title, start, allDay, location }) =>
      `Add “${title}” on ${show(start, allDay)}${location ? ` at ${location}` : ''} to your calendar?`,
    async execute(args) {
      if (!String(args.title ?? '').trim()) throw new Error('The event needs a title.');
      const start = readTime(args.start, 'start');
      let end = args.end ? readTime(args.end, 'end') : new Date(start.getTime() + (args.allDay ? DAY : DAY / 24));
      if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + (args.allDay ? DAY : DAY / 24));
      await permit();
      const details = {
        title: String(args.title),
        startDate: start,
        endDate: end,
        ...(args.allDay ? { allDay: true } : {}),
        ...(args.location ? { location: String(args.location) } : {}),
        ...(args.notes ? { notes: String(args.notes) } : {}),
      };
      // iOS has a default calendar; Android doesn't, so take the user's main one that can be changed.
      let calendar: any;
      try {
        calendar = modern ? Calendar.getDefaultCalendarSync?.() : await Calendar.getDefaultCalendarAsync?.();
      } catch {
        // not available on this platform
      }
      if (!calendar) {
        const writable = (await calendars()).filter((c) => c.allowsModifications);
        calendar = writable.find((c) => c.isPrimary) ?? writable[0];
      }
      if (!calendar) throw new Error('There is no calendar on this phone that events can be added to.');
      if (modern) await calendar.createEvent(details);
      else await Calendar.createEventAsync!(calendar.id, details);
      return { added: true, title: details.title, start: localTime(start), end: localTime(end), calendar: calendar.title };
    },
  };

  const now: AppTool = {
    description: "Get the date, time and time zone on the user's phone.",
    parameters: { type: 'object', properties: {} },
    label: 'Time on your phone',
    needsApproval: false,
    execute: () => ({ now: localTime(Date.now()), timeZone: timeZone(), weekday: new Date().toLocaleDateString('en-US', { weekday: 'long' }) }),
  };
  return { list_calendar_events: list, create_calendar_event: create, get_current_time: now };
}

function contactTools(Contacts: ContactsModule): AppTools {
  const search: AppTool<{ name: string }> = {
    description: "Find people in the user's contacts by name, with their phone numbers and email addresses.",
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'All or part of the name' } }, required: ['name'] },
    label: 'Your contacts',
    approvalMessage: ({ name }) => `Look for “${name}” in your contacts?`,
    async execute({ name }) {
      const query = String(name ?? '').trim();
      // Without a name this would hand over the whole address book.
      if (!query) throw new Error('A name to look for is needed.');
      await allow(Contacts.requestPermissionsAsync, 'contacts');
      const found: any[] =
        typeof Contacts.Contact?.getAllDetails === 'function'
          ? await Contacts.Contact.getAllDetails(['fullName', 'phones', 'emails'], { name: query, limit: 10 })
          : (await Contacts.getContactsAsync!({ name: query, fields: ['phoneNumbers', 'emails'], pageSize: 10 })).data;
      return {
        contacts: found.slice(0, 10).map((c) => ({
          name: c.fullName ?? c.name,
          phones: (c.phones ?? c.phoneNumbers ?? []).map((p: any) => p.number).filter(Boolean),
          emails: (c.emails ?? []).map((e: any) => e.address ?? e.email).filter(Boolean),
        })),
      };
    },
  };
  return { search_contacts: search };
}

/** Tools for the phone's location, calendar and contacts. Only the modules you pass in are used. */
export function createExpoDeviceTools(options: ExpoDeviceToolsOptions): AppTools {
  const { Location, Calendar, Contacts, needsApproval = true } = options;
  const tools: AppTools = {
    ...(Location ? locationTools(Location) : {}),
    ...(Calendar ? calendarTools(Calendar) : {}),
    ...(Contacts ? contactTools(Contacts) : {}),
  };
  // Set on the object itself: copying it would freeze the descriptions that mention today's date.
  for (const tool of Object.values(tools)) tool.needsApproval ??= needsApproval;
  return tools;
}
