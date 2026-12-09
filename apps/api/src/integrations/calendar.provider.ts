import { appConfig } from '../config/app-config';
import { calendarClient } from './google-clients';
import type { CalendarProvider, CalendarReminderInput, CalendarResult } from './types';

export class GoogleCalendarProvider implements CalendarProvider {
  readonly mode = 'real' as const;

  async createReminder(input: CalendarReminderInput): Promise<CalendarResult> {
    const timeZone = process.env.APP_TIMEZONE || 'Africa/Addis_Ababa';
    const response = await calendarClient().events.insert({
      calendarId: appConfig.google.calendarId,
      requestBody: {
        summary: input.title,
        description: input.description,
        start: { dateTime: `${input.date}T09:00:00`, timeZone },
        end: { dateTime: `${input.date}T09:30:00`, timeZone },
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
      },
    });
    return {
      eventId: response.data.id ?? `gcal-${Date.now()}`,
      htmlLink: response.data.htmlLink ?? undefined,
    };
  }
}

export class DemoCalendarProvider implements CalendarProvider {
  readonly mode = 'demo' as const;

  async createReminder(_input: CalendarReminderInput): Promise<CalendarResult> {
    return { eventId: `demo-event-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  }
}
