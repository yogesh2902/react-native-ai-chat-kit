import { describe, expect, it, vi } from 'vitest';
import { createExpoDeviceTools } from '../adapters/deviceTools';
import { appToolDefinitions } from '../appTools';

const ctx = { toolCallId: 't', signal: new AbortController().signal };
const granted = async () => ({ granted: true });

describe('createExpoDeviceTools', () => {
  it('offers only what it was given, and asks first', () => {
    expect(Object.keys(createExpoDeviceTools({}))).toEqual([]);
    const tools = createExpoDeviceTools({ Location: { requestForegroundPermissionsAsync: granted, getCurrentPositionAsync: vi.fn() } });
    expect(Object.keys(tools)).toEqual(['get_location']);
    expect(tools.get_location!.needsApproval).toBe(true);
  });

  it('reads the location, with the address when there is one', async () => {
    const Location = {
      requestForegroundPermissionsAsync: granted,
      getCurrentPositionAsync: async () => ({ coords: { latitude: 15.5123456, longitude: 73.7, accuracy: 12.4 } }),
      reverseGeocodeAsync: vi.fn(async () => [{ name: 'Fort Aguada', city: 'Candolim', region: 'Goa', country: 'India' }]),
    };
    const { get_location } = createExpoDeviceTools({ Location });
    expect(await get_location!.execute({}, ctx)).toEqual({ latitude: 15.51235, longitude: 73.7, accuracyMeters: 12, address: 'Fort Aguada, Candolim, Goa, India' });
    Location.reverseGeocodeAsync.mockRejectedValue(new Error('not on web'));
    expect(await get_location!.execute({}, ctx)).not.toHaveProperty('address');
  });

  it('explains a refused permission', async () => {
    const { get_location } = createExpoDeviceTools({ Location: { requestForegroundPermissionsAsync: async () => ({ granted: false }), getCurrentPositionAsync: vi.fn() } });
    await expect(get_location!.execute({}, ctx)).rejects.toThrow(/not allowed access to their location/);
  });

  it('works with the new calendar API', async () => {
    const createEvent = vi.fn(async () => ({ id: 'e' }));
    const legacy = () => Promise.reject(new Error('deprecated')); // SDK 58 still exports the old names, and they throw
    const Calendar = {
      requestCalendarPermissions: vi.fn(granted),
      getCalendars: async () => [{ id: 'ro', title: 'Holidays', allowsModifications: false }, { id: 'w', title: 'Work', allowsModifications: true, createEvent }],
      listEvents: vi.fn(async (_ids: string[], _start: Date, _end: Date) => [
        { title: 'Later', startDate: new Date(2026, 0, 5, 15), endDate: new Date(2026, 0, 5, 16) },
        { title: 'Standup', startDate: new Date(2026, 0, 5, 9, 30), endDate: new Date(2026, 0, 5, 10), location: 'Room 2' },
      ]),
      getDefaultCalendarSync: () => {
        throw new Error('not on Android');
      },
      getCalendarsAsync: legacy,
      getEventsAsync: legacy,
      createEventAsync: legacy,
    };
    const tools = createExpoDeviceTools({ Calendar });
    const listed: any = await tools.list_calendar_events!.execute({ start: '2026-01-05', end: '2026-01-05' }, ctx);
    expect(listed.events).toEqual([
      { title: 'Standup', start: '2026-01-05T09:30', end: '2026-01-05T10:00', location: 'Room 2' },
      { title: 'Later', start: '2026-01-05T15:00', end: '2026-01-05T16:00' },
    ]);
    // A plain date means that day here, all of it.
    const [ids, start, end] = Calendar.listEvents.mock.calls[0]!;
    expect(ids).toEqual(['ro', 'w']);
    expect([start, end]).toEqual([new Date(2026, 0, 5), new Date(2026, 0, 6)]);

    const added = await tools.create_calendar_event!.execute({ title: 'Lunch', start: '2026-01-06T13:00' }, ctx);
    expect(createEvent).toHaveBeenCalledWith({ title: 'Lunch', startDate: new Date(2026, 0, 6, 13), endDate: new Date(2026, 0, 6, 14) });
    expect(added).toMatchObject({ added: true, calendar: 'Work', end: '2026-01-06T14:00' });
    await expect(tools.create_calendar_event!.execute({ title: 'x', start: 'next tuesday-ish' }, ctx)).rejects.toThrow(/must be a date/);
  });

  it('works with the older calendar API', async () => {
    const createEventAsync = vi.fn(async () => 'id');
    const Calendar = {
      requestCalendarPermissionsAsync: granted,
      getCalendarsAsync: async () => [{ id: 'a' }],
      getEventsAsync: async () => [{ title: 'Trip', allDay: true, startDate: new Date(2026, 0, 5), endDate: new Date(2026, 0, 6) }],
      getDefaultCalendarAsync: async () => ({ id: 'default', title: 'Home' }),
      createEventAsync,
    };
    const tools = createExpoDeviceTools({ Calendar, needsApproval: false });
    expect(tools.create_calendar_event!.needsApproval).toBe(false);
    expect(await tools.list_calendar_events!.execute({ start: '2026-01-05T00:00', end: '2026-01-07T00:00' }, ctx)).toMatchObject({
      events: [{ title: 'Trip', start: '2026-01-05', allDay: true }],
    });
    await tools.create_calendar_event!.execute({ title: 'Trip', start: '2026-01-05', allDay: true }, ctx);
    expect(createEventAsync).toHaveBeenCalledWith('default', expect.objectContaining({ allDay: true, endDate: new Date(2026, 0, 6) }));
  });

  it("tells the model today's date on every request", () => {
    const Calendar = { requestCalendarPermissionsAsync: granted, getCalendarsAsync: async () => [] };
    const tools = createExpoDeviceTools({ Calendar });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 4, 1, 12));
      expect(appToolDefinitions(tools)!.find((t) => t.name === 'create_calendar_event')!.description).toContain('2026-05-01');
      vi.setSystemTime(new Date(2026, 4, 2, 12));
      expect(appToolDefinitions(tools)!.find((t) => t.name === 'create_calendar_event')!.description).toContain('2026-05-02');
    } finally {
      vi.useRealTimers();
    }
    expect(tools.create_calendar_event!.approvalMessage).toBeTypeOf('function');
    expect(tools.get_current_time!.needsApproval).toBe(false);
  });

  it('searches contacts by name only, with both APIs', async () => {
    const getAllDetails = vi.fn(async () => [{ id: '1', fullName: 'Asha Rao', phones: [{ number: '+91 1' }], emails: [{ address: 'a@x.in' }] }]);
    const getContactsAsync = vi.fn(async () => ({ data: [{ name: 'Asha Rao', phoneNumbers: [{ number: '+91 1' }], emails: [{ email: 'a@x.in' }] }] }));
    const expected = { contacts: [{ name: 'Asha Rao', phones: ['+91 1'], emails: ['a@x.in'] }] };
    const modern = createExpoDeviceTools({ Contacts: { requestPermissionsAsync: granted, Contact: { getAllDetails }, getContactsAsync } });
    const older = createExpoDeviceTools({ Contacts: { requestPermissionsAsync: granted, getContactsAsync } });
    expect(await modern.search_contacts!.execute({ name: 'asha' }, ctx)).toEqual(expected);
    expect(getContactsAsync).not.toHaveBeenCalled();
    expect(await older.search_contacts!.execute({ name: 'asha' }, ctx)).toEqual(expected);
    await expect(modern.search_contacts!.execute({ name: ' ' }, ctx)).rejects.toThrow(/name/); // never the whole address book
  });
});
