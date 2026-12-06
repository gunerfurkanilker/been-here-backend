import { GlobalRank } from '../../../common/enums';

export interface RouteAuthorSummary {
    id: string;
    username: string;
    display_name: string | null;
    avatar_url: string | null;
    global_rank: GlobalRank;
    rank_label: string;
}

export interface DeckTravelerSummary {
    id: string;
    username: string;
    display_name: string;
    avatar_url: string;
    home_country_code: string;
    home_country_name: string;
    home_city: string;
    flag_emoji: string;
    global_rank: GlobalRank;
    rank_label: string;
    routes_count: number;
    is_global_explorer: boolean;
}

export interface RouteDocumentWithDownloadUrl {
    id: string;
    route_id: string;
    user_id: string;
    title: string;
    file_name: string;
    mime_type: string;
    file_size_bytes: number | null;
    storage_key: string;
    is_private: boolean;
    created_at: Date;
    download_url: string;
}
