import { BadRequestException, Injectable } from '@nestjs/common';
import {
    BASELINE_USD_EXCHANGE_RATES,
    COUNTRIES_CATALOG,
    parseMultiContinentFilter,
    resolveCountryMetadata,
} from '../../../common/constants/geography.constants';
import { CURRENCY_SYMBOLS, RouteDateMode } from '../../../common/enums';
import { TURKISH_MONTH_NAMES } from '../constants/routes.constants';
import { UserRoutesFilterQueryDto } from '../dto/routes.dto';
import { Route } from '../entities/route.entity';

@Injectable()
export class RoutePlanningMapper {
    /**
     * Tarih aralığından gün sayısını hesaplar; tarih yoksa girilen veya varsayılan gün sayısını döner.
     */
    resolveDurationDays(
        startDate?: Date | null,
        endDate?: Date | null,
        explicitDays?: number,
    ): number {
        if (explicitDays && explicitDays >= 1) {
            return explicitDays;
        }
        if (startDate && endDate) {
            const diffMs =
                new Date(endDate).getTime() - new Date(startDate).getTime();
            const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24)) + 1;
            return Math.max(1, days);
        }
        return 1;
    }

    /**
     * Para birimi kodunu yerel sembole çevirir (CURRENCY_SYMBOLS -> BASELINE_USD_EXCHANGE_RATES -> ham kod).
     */
    resolveCurrencySymbol(currency?: string | null): string {
        const raw = currency ?? 'TRY';
        const currencyKey = raw.trim().toUpperCase();
        return (
            CURRENCY_SYMBOLS[currencyKey] ??
            CURRENCY_SYMBOLS[raw] ??
            BASELINE_USD_EXCHANGE_RATES[currencyKey]?.symbol ??
            raw
        );
    }

    /**
     * Ülke listesi veya açık kıta bilgisinden rotanın ana kıtasını çözümler.
     */
    resolveRouteContinent(
        countries?: string[] | null,
        explicitContinent?: string | null,
    ): string | null {
        if (explicitContinent && explicitContinent.trim()) {
            const parsed = parseMultiContinentFilter(explicitContinent);
            if (parsed.length > 0) {
                return parsed[0];
            }
            const upper = explicitContinent.trim().toUpperCase();
            if (upper !== 'GLOBAL') {
                return upper;
            }
        }

        for (const country of countries ?? []) {
            const meta = resolveCountryMetadata(country);
            if (meta) {
                return meta.continent;
            }
        }

        return null;
    }

    /**
     * Ülke kodlarını/adlarını `COUNTRIES_CATALOG` üzerindeki Türkçe ülke adlarına çevirir.
     */
    resolveRouteCountryNames(countries?: string[] | null): string[] {
        const seen = new Set<string>();
        const names: string[] = [];

        for (const raw of countries ?? []) {
            const trimmed = raw?.trim();
            if (!trimmed) continue;
            const meta = resolveCountryMetadata(trimmed);
            const resolved = meta ? meta.name_tr : trimmed;
            if (!seen.has(resolved)) {
                seen.add(resolved);
                names.push(resolved);
            }
        }

        return names;
    }

    parseDateParts(
        value?: Date | string | null,
    ): { year: number; month: number; day: number } | null {
        if (!value) return null;
        if (typeof value === 'string') {
            const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
            if (isoDateMatch) {
                return {
                    year: Number(isoDateMatch[1]),
                    month: Number(isoDateMatch[2]) - 1,
                    day: Number(isoDateMatch[3]),
                };
            }
        }
        const parsed = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(parsed.getTime())) {
            return null;
        }
        return {
            year: parsed.getUTCFullYear(),
            month: parsed.getUTCMonth(),
            day: parsed.getUTCDate(),
        };
    }

    toUtcDayTimestamp(value?: Date | string | null): number | null {
        const parts = this.parseDateParts(value);
        if (!parts) return null;
        return Date.UTC(parts.year, parts.month, parts.day);
    }

    /**
     * Tarih moduna göre başlangıç / bitiş tarih aralığı tutarlılığını doğrular.
     */
    validateRouteDateRange(
        dateMode: RouteDateMode,
        startDate?: Date | string | null,
        endDate?: Date | string | null,
    ): void {
        if (startDate && !this.parseDateParts(startDate)) {
            throw new BadRequestException('Geçersiz başlangıç tarihi.');
        }
        if (endDate && !this.parseDateParts(endDate)) {
            throw new BadRequestException('Geçersiz bitiş tarihi.');
        }

        const startDay = this.toUtcDayTimestamp(startDate);
        const endDay = this.toUtcDayTimestamp(endDate);

        if (startDay === null || endDay === null) {
            return;
        }

        if (
            dateMode === RouteDateMode.CUSTOM_RANGE ||
            dateMode === RouteDateMode.CURRENT_OR_PAST_TRIP
        ) {
            if (startDay > endDay) {
                throw new BadRequestException(
                    'Başlangıç tarihi bitiş tarihinden sonra olamaz.',
                );
            }
        }

        if (dateMode === RouteDateMode.CURRENT_OR_PAST_TRIP) {
            const now = new Date();
            const todayDay = Date.UTC(
                now.getUTCFullYear(),
                now.getUTCMonth(),
                now.getUTCDate(),
            );
            if (todayDay < startDay || todayDay > endDay) {
                throw new BadRequestException(
                    'Anlık Gezi modu için seçilen tarih aralığı bugünü kapsamalıdır.',
                );
            }
        }
    }

    /**
     * `date_range_label` -> `start_date / end_date` -> `flexible_period` sırasıyla okunabilir tarih metni üretir.
     */
    formatDateRangeText(
        route: Pick<
            Route,
            'date_range_label' | 'start_date' | 'end_date' | 'flexible_period'
        > & { date_mode?: RouteDateMode | null },
    ): string {
        if (route.date_range_label && route.date_range_label.trim()) {
            return route.date_range_label.trim();
        }

        const startParts = this.parseDateParts(route.start_date);
        const endParts = this.parseDateParts(route.end_date);

        if (startParts && endParts) {
            const startMonthName = TURKISH_MONTH_NAMES[startParts.month];
            const endMonthName = TURKISH_MONTH_NAMES[endParts.month];
            if (
                startParts.year === endParts.year &&
                startParts.month === endParts.month &&
                startParts.day === endParts.day
            ) {
                return `${startParts.day} ${startMonthName} ${startParts.year}`;
            }
            if (
                startParts.year === endParts.year &&
                startParts.month === endParts.month
            ) {
                return `${startParts.day} - ${endParts.day} ${startMonthName} ${startParts.year}`;
            }
            if (startParts.year === endParts.year) {
                return `${startParts.day} ${startMonthName} - ${endParts.day} ${endMonthName} ${startParts.year}`;
            }
            return `${startParts.day} ${startMonthName} ${startParts.year} - ${endParts.day} ${endMonthName} ${endParts.year}`;
        }

        if (startParts) {
            return `${startParts.day} ${TURKISH_MONTH_NAMES[startParts.month]} ${startParts.year}`;
        }
        if (endParts) {
            return `${endParts.day} ${TURKISH_MONTH_NAMES[endParts.month]} ${endParts.year}`;
        }

        if (route.flexible_period && route.flexible_period.trim()) {
            return route.flexible_period.trim();
        }

        switch (route.date_mode) {
            case RouteDateMode.CURRENT_OR_PAST_TRIP:
                return 'Şu An / Geçmiş Gezi';
            case RouteDateMode.UPCOMING_WEEKEND:
                return 'Bu Hafta Sonu';
            case RouteDateMode.SEASONS:
                return 'Mevsimler Esnek';
            default:
                return 'Tarih Esnek';
        }
    }

    findMatchingCountryCodesForKeyword(keyword: string): string[] {
        const qLower = keyword
            .trim()
            .toLowerCase()
            .replace(/\u0307/g, '');
        if (!qLower) return [];

        const codes = new Set<string>();
        for (const country of COUNTRIES_CATALOG) {
            const candidates = [
                country.code,
                country.name_tr,
                country.name_en,
                ...(country.aliases ?? []),
            ];
            if (
                candidates.some((cand) =>
                    cand
                        .toLowerCase()
                        .replace(/\u0307/g, '')
                        .includes(qLower),
                )
            ) {
                codes.add(country.code.toUpperCase());
            }
        }
        return Array.from(codes);
    }

    normalizeDepartureCountryCode(code?: string | null): string | null {
        if (code === null || code === undefined) {
            return null;
        }
        const trimmed = code.trim().toUpperCase();
        return trimmed.length > 0 ? trimmed : null;
    }

    normalizeDepartureCity(city?: string | null): string | null {
        if (city === null || city === undefined) {
            return null;
        }
        const trimmed = city.trim();
        return trimmed.length > 0 ? trimmed : null;
    }

    deduplicateEnumArray<T>(values?: T[] | null): T[] {
        if (!Array.isArray(values) || values.length === 0) {
            return [];
        }
        return Array.from(new Set(values));
    }

    /**
     * Paylaşılan Rotalar (PUBLISHED) ve Kişisel Anılarım (PRIVATE_MEMORY) listelerini
     * Ülke, Şehir ve Tarih (başlangıç/bitiş veya yıl) bazlı filtreler.
     */
    applyRouteLocationAndDateFilters(
        routes: Route[],
        filter?: UserRoutesFilterQueryDto,
    ): Route[] {
        if (!filter) {
            return routes;
        }

        return routes.filter((route) => {
            if (filter.status && route.status !== filter.status) {
                return false;
            }

            if (filter.country) {
                const targetCountry = filter.country.trim().toLowerCase();
                const routeCountries = (route.countries ?? []).map((c) =>
                    c.toLowerCase(),
                );
                if (!routeCountries.some((c) => c.includes(targetCountry))) {
                    return false;
                }
            }

            if (filter.city) {
                const targetCity = filter.city.trim().toLowerCase();
                const routeCities = (route.cities ?? []).map((c) =>
                    c.toLowerCase(),
                );
                if (!routeCities.some((c) => c.includes(targetCity))) {
                    return false;
                }
            }

            const referenceDate = route.start_date
                ? new Date(route.start_date)
                : new Date(route.created_at);

            if (filter.year !== undefined) {
                if (referenceDate.getUTCFullYear() !== Number(filter.year)) {
                    return false;
                }
            }

            if (filter.start_date) {
                const fromDate = new Date(filter.start_date);
                if (referenceDate < fromDate) {
                    return false;
                }
            }

            if (filter.end_date) {
                const toDate = new Date(filter.end_date);
                const endRef = route.end_date
                    ? new Date(route.end_date)
                    : referenceDate;
                if (endRef > toDate) {
                    return false;
                }
            }

            return true;
        });
    }
}
