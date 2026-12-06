import {
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import {
    AnswerRouteQuestionDto,
    CreateRouteQuestionDto,
    UpdateRouteQaSettingsDto,
    UserQuestionsQueryDto,
} from '../dto/routes.dto';
import { RouteQuestion } from '../entities/route-question.entity';
import { Route } from '../entities/route.entity';
import { RouteEnrichmentService } from './route-enrichment.service';

@Injectable()
export class RouteQaService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteQuestion)
        private readonly questionRepo?: Repository<RouteQuestion>,
    ) {}

    /**
     * Rotaya ait Soru & Cevap (Q&A) kayıtlarını (`route_questions` tablosundan) listeler.
     */
    async getRouteQuestions(routeId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        if (!this.questionRepo) {
            return {
                route_id: route.id,
                is_qa_enabled: route.is_qa_enabled,
                items: [],
                count: 0,
            };
        }

        const questions = await this.questionRepo.find({
            where: { route_id: route.id },
            order: { created_at: 'DESC' },
        });

        const enrichedQuestions =
            await this.enrichmentService.enrichQuestionsWithAsker(
                questions ?? [],
            );

        return {
            route_id: route.id,
            is_qa_enabled: route.is_qa_enabled,
            items: enrichedQuestions,
            count: enrichedQuestions.length,
        };
    }

    /**
     * Bir rotaya yeni soru sorar (`route_questions` tablosuna kaydeder).
     * Eğer rota sahibi ilgili rotanın Q&A özelliğini kapattıysa (`is_qa_enabled = false`) izin vermez.
     */
    async askRouteQuestion(
        user: User,
        routeId: string,
        dto: CreateRouteQuestionDto,
    ) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (!route.is_qa_enabled) {
            throw new ForbiddenException(
                'Bu rota için Soru & Cevap (Q&A) özelliği rota sahibi tarafından kapatılmıştır.',
            );
        }
        if (!this.questionRepo) {
            throw new NotFoundException('Soru & Cevap servisi hazır değil.');
        }

        const created = this.questionRepo.create({
            route_id: route.id,
            route_owner_id: route.user_id,
            asker_user_id: user.id,
            question_text: dto.question_text.trim(),
            answer_text: null,
            answered_at: null,
        });

        return this.questionRepo.save(created);
    }

    /**
     * Kullanıcının kendi profilindeki "Soru & Cevap (Q&A)" sekmesi:
     * Kendi rotalarına sorulan tüm soruları (bekleyen / cevaplanan filtreli) getirir.
     */
    async getMyReceivedQuestions(user: User, query?: UserQuestionsQueryDto) {
        if (!this.questionRepo) {
            return { items: [], count: 0 };
        }

        const allQuestions = await this.questionRepo.find({
            where: query?.route_id
                ? { route_owner_id: user.id, route_id: query.route_id }
                : { route_owner_id: user.id },
            order: { created_at: 'DESC' },
        });

        const statusFilter = query?.status ?? 'ALL';
        const filtered = allQuestions.filter((q) => {
            if (statusFilter === 'UNANSWERED') return !q.answer_text;
            if (statusFilter === 'ANSWERED') return Boolean(q.answer_text);
            return true;
        });

        const enrichedFiltered =
            await this.enrichmentService.enrichQuestionsWithAsker(filtered);

        return {
            status: statusFilter,
            items: enrichedFiltered,
            count: enrichedFiltered.length,
            unanswered_count: allQuestions.filter((q) => !q.answer_text).length,
        };
    }

    /**
     * Rota sahibinin kendi profilinden sorulan bir soruyu cevaplamasını sağlar.
     */
    async answerRouteQuestion(
        user: User,
        questionId: string,
        dto: AnswerRouteQuestionDto,
    ) {
        if (!this.questionRepo) {
            throw new NotFoundException('Soru & Cevap servisi hazır değil.');
        }

        const question = await this.questionRepo.findOne({
            where: { id: questionId },
        });
        if (!question) {
            throw new NotFoundException('Soru bulunamadı.');
        }
        if (question.route_owner_id !== user.id) {
            throw new ForbiddenException(
                'Yalnızca kendi rotanıza sorulan soruları cevaplayabilirsiniz.',
            );
        }

        question.answer_text = dto.answer_text.trim();
        question.answered_at = new Date();
        return this.questionRepo.save(question);
    }

    /**
     * Rota sahibinin kendi profilinden ilgili rotanın Q&A (Soru & Cevap) fonksiyonunu açıp kapatmasını sağlar.
     */
    async updateRouteQaSettings(
        user: User,
        routeId: string,
        dto: UpdateRouteQaSettingsDto,
    ) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException(
                'Bu rotanın Soru & Cevap ayarlarını değiştirme yetkiniz yok.',
            );
        }

        route.is_qa_enabled = dto.is_qa_enabled;
        await this.routeRepo.save(route);

        return {
            route_id: route.id,
            is_qa_enabled: route.is_qa_enabled,
        };
    }
}
