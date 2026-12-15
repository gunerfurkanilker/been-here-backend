import type { PlaceOpeningPeriod } from '../places/entities/place.entity';

/**
 * OSM `opening_hours` etiketinin yaygın alt kümesini çözer:
 * `24/7`, `Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off`, virgülle birden fazla
 * gün/saat aralığı, gece yarısını geçen aralıklar (`18:00-02:00`).
 * `PH` (resmi tatil) kuralları yok sayılır. Ay, tarih, hafta numarası,
 * gün doğumu, açık uçlu (`+`) veya yorum içeren ifadeler çözülmez: bu durumda
 * yalnızca ham metin saklanır ve "şimdi açık" rozeti gösterilmez.
 *
 * Çıktı, mobilin Google'dan alıştığı biçimdedir: Pazartesi'den başlayan 7
 * satırlık Türkçe `weekday_descriptions` ve `periods` (gün: 0 = Pazar).
 */

export interface ParsedOsmOpeningHours {
    weekday_descriptions: string[];
    closed_days: string[];
    periods: PlaceOpeningPeriod[];
}

/** OSM gün kısaltmaları, Pazartesi = 0. */
const OSM_DAYS = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'];
const TR_DAY_NAMES = [
    'Pazartesi',
    'Salı',
    'Çarşamba',
    'Perşembe',
    'Cuma',
    'Cumartesi',
    'Pazar',
];

type DayRanges = Array<[number, number]>; // dakika cinsinden [başlangıç, bitiş]

const TIME_RANGE = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;
const DAY_TOKEN = /^(mo|tu|we|th|fr|sa|su)(?:-(mo|tu|we|th|fr|sa|su))?$/;

function parseDaySelector(selector: string): number[] | null {
    const days = new Set<number>();
    for (const token of selector.split(',')) {
        const match = DAY_TOKEN.exec(token.trim());
        if (!match) return null;
        const start = OSM_DAYS.indexOf(match[1]);
        const end = match[2] ? OSM_DAYS.indexOf(match[2]) : start;
        for (let i = start; ; i = (i + 1) % 7) {
            days.add(i);
            if (i === end) break;
        }
    }
    return Array.from(days);
}

function parseTimeSelector(selector: string): DayRanges | null {
    const ranges: DayRanges = [];
    for (const token of selector.split(',')) {
        const match = TIME_RANGE.exec(token.trim());
        if (!match) return null;
        const [h1, m1, h2, m2] = match.slice(1).map(Number);
        if (m1 > 59 || m2 > 59 || h1 > 24 || h2 > 48) return null;
        const start = h1 * 60 + m1;
        let end = h2 * 60 + m2;
        if (end <= start) end += 24 * 60; // gece yarısını geçen aralık
        if (start >= 24 * 60 || end - start > 24 * 60) return null;
        ranges.push([start, end]);
    }
    return ranges;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const formatMinute = (minute: number): string =>
    `${pad(Math.floor((minute % 1440) / 60))}:${pad(minute % 60)}`;

export function parseOsmOpeningHours(
    raw: string | null | undefined,
): ParsedOsmOpeningHours | null {
    const text = raw
        ?.trim()
        .toLowerCase()
        .replace(/[–—]/g, '-')
        .replace(/\s*([,-])\s*/g, '$1')
        .replace(/\s+/g, ' ');
    if (!text) return null;

    // Haftanın 7 günü için açık aralıklar; null = hiçbir kural değinmedi (kapalı).
    const week: Array<DayRanges | null> = Array.from({ length: 7 }, () => null);

    if (text === '24/7') {
        for (let d = 0; d < 7; d++) week[d] = [[0, 1440]];
    } else {
        const rules = text
            .split(';')
            .map((r) => r.trim())
            .filter(Boolean);
        if (rules.length === 0) return null;
        for (const rule of rules) {
            // Resmi tatil kuralları ("PH off", "PH 10:00-12:00") yok sayılır.
            if (/^ph\b/.test(rule)) continue;
            const parts = rule.split(' ');
            let days = [0, 1, 2, 3, 4, 5, 6];
            let rest = parts;
            if (DAY_TOKEN.test(parts[0].split(',')[0])) {
                // "Mo-Fr,PH" gibi tatil eki varsa tatili at.
                const selector = parts[0]
                    .split(',')
                    .filter((t) => t !== 'ph')
                    .join(',');
                const parsedDays = parseDaySelector(selector);
                if (!parsedDays) return null;
                days = parsedDays;
                rest = parts.slice(1);
            }
            const timePart = rest.join('');
            let ranges: DayRanges | null;
            if (timePart === 'off' || timePart === 'closed') {
                ranges = [];
            } else if (timePart === '24/7' || timePart === '00:00-24:00') {
                ranges = [[0, 1440]];
            } else {
                ranges = parseTimeSelector(timePart);
                if (!ranges || ranges.length === 0) return null;
            }
            // OSM'de sonraki kural, belirttiği günlerde öncekini geçersiz kılar.
            for (const d of days) week[d] = ranges;
        }
    }

    const isAlwaysOpen = week.every(
        (r) => r?.length === 1 && r[0][0] === 0 && r[0][1] === 1440,
    );
    const periods: PlaceOpeningPeriod[] = [];
    if (isAlwaysOpen) {
        // Google biçiminde 7/24: kapanışı olmayan tek periyot.
        periods.push({ open: { day: 0, hour: 0, minute: 0 } });
    } else {
        week.forEach((ranges, osmDay) => {
            const googleDay = (osmDay + 1) % 7;
            for (const [start, end] of ranges ?? []) {
                const closeDay = (googleDay + Math.floor(end / 1440)) % 7;
                periods.push({
                    open: {
                        day: googleDay,
                        hour: Math.floor(start / 60),
                        minute: start % 60,
                    },
                    close: {
                        day: closeDay,
                        hour: Math.floor((end % 1440) / 60),
                        minute: end % 60,
                    },
                });
            }
        });
    }

    const weekdayDescriptions = week.map((ranges, d) => {
        if (!ranges || ranges.length === 0) return `${TR_DAY_NAMES[d]}: Kapalı`;
        if (
            ranges.length === 1 &&
            ranges[0][0] === 0 &&
            ranges[0][1] === 1440
        ) {
            return `${TR_DAY_NAMES[d]}: 24 saat açık`;
        }
        return `${TR_DAY_NAMES[d]}: ${ranges
            .map(([s, e]) => `${formatMinute(s)}–${formatMinute(e)}`)
            .join(', ')}`;
    });
    const openDayCount = week.filter((r) => r && r.length > 0).length;
    const closedDays =
        openDayCount === 0
            ? []
            : TR_DAY_NAMES.filter((_, d) => !week[d] || week[d].length === 0);

    if (openDayCount === 0) return null;

    return {
        weekday_descriptions: weekdayDescriptions,
        closed_days: closedDays,
        periods,
    };
}

/** IANA saat dilimi için şu anki UTC ofseti (dakika). */
export function resolveUtcOffsetMinutes(
    timeZone: string,
    at: Date = new Date(),
): number | null {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone,
            timeZoneName: 'longOffset',
        }).formatToParts(at);
        const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
        if (name === 'GMT') return 0;
        const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
        if (!match) return null;
        const minutes = Number(match[2]) * 60 + Number(match[3]);
        return match[1] === '-' ? -minutes : minutes;
    } catch {
        return null;
    }
}
