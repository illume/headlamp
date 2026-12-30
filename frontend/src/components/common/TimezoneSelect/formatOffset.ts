/*
 * Copyright 2025 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Formats a UTC offset given in hours, so 5.5 becomes +5:30 and 9 stays +9. */
export function formatOffset(offset: number) {
  if (!Number.isFinite(offset)) {
    return '';
  }
  const absoluteMinutes = Math.abs(offset) * 60;
  if (!Number.isFinite(absoluteMinutes)) {
    return '';
  }
  const minutes = Math.round(absoluteMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const sign = offset < 0 && minutes !== 0 ? '-' : '+';
  return `${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

/** Returns the current UTC offset in hours for an IANA timezone using Intl. */
export function getTimezoneOffsetHours(timeZone: string, date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(date);
  const tzPart = parts.find(part => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = tzPart.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
  if (!match) {
    return 0;
  }
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = match[3] ? Number(match[3]) : 0;
  return sign * (hours + minutes / 60);
}
