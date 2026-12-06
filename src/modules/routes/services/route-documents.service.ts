import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { CreateRouteDocumentDto } from '../dto/routes.dto';
import { RouteDocument } from '../entities/route-document.entity';
import { Route } from '../entities/route.entity';
import { RouteDocumentWithDownloadUrl } from '../types/routes.types';
import { RouteEnrichmentService } from './route-enrichment.service';

@Injectable()
export class RouteDocumentsService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteDocument)
        private readonly documentRepo?: Repository<RouteDocument>,
    ) {}

    /**
     * Rota sahibine özel seyahat evraklarını kısa ömürlü imzalı indirme URL'leriyle listeler.
     */
    async getRouteDocuments(user: User, routeId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException(
                'Seyahat evrakları yalnızca rota sahibine özeldir.',
            );
        }

        const rawDocs = this.documentRepo
            ? ((await this.documentRepo.find({
                  where: { route_id: route.id, user_id: user.id },
                  order: { created_at: 'DESC' },
              })) ?? [])
            : [];

        const documents = await Promise.all(
            rawDocs.map((doc) =>
                this.enrichmentService.enrichRouteDocument(doc),
            ),
        );

        return {
            route_id: route.id,
            documents,
            total: documents.length,
        };
    }

    /**
     * Rota sahibine özel seyahat evrakı kaydı oluşturur (her zaman `is_private: true`).
     */
    async addRouteDocument(
        user: User,
        routeId: string,
        dto: CreateRouteDocumentDto,
    ): Promise<RouteDocumentWithDownloadUrl> {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException(
                'Seyahat evrakları yalnızca rota sahibine özeldir.',
            );
        }
        if (!this.documentRepo) {
            throw new NotFoundException('Seyahat evrakı servisi hazır değil.');
        }

        const storageKey = dto.storage_key.trim();
        const expectedPrefix = `private/users/${user.id}/`;
        if (
            !storageKey.startsWith(expectedPrefix) ||
            storageKey.length <= expectedPrefix.length ||
            storageKey.includes('..')
        ) {
            throw new BadRequestException(
                `Geçersiz storage_key. Seyahat evrakı anahtarı '${expectedPrefix}' ile başlamalıdır.`,
            );
        }

        const title = dto.title.trim();
        const fileName = dto.file_name.trim();
        if (!title || !fileName) {
            throw new BadRequestException(
                'Evrak başlığı ve dosya adı boş olamaz.',
            );
        }

        const entity = this.documentRepo.create({
            route_id: route.id,
            user_id: user.id,
            title,
            file_name: fileName,
            mime_type: dto.mime_type,
            file_size_bytes: dto.file_size_bytes ?? null,
            storage_key: storageKey,
            is_private: true,
        });

        const saved = await this.documentRepo.save(entity);
        return this.enrichmentService.enrichRouteDocument(saved);
    }

    /**
     * Rota sahibine özel bir seyahat evrakını kalıcı olarak siler.
     */
    async removeRouteDocument(user: User, routeId: string, documentId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException(
                'Seyahat evrakları yalnızca rota sahibine özeldir.',
            );
        }
        if (!this.documentRepo) {
            throw new NotFoundException('Seyahat evrakı servisi hazır değil.');
        }

        const existingDoc = await this.documentRepo.findOne({
            where: { id: documentId, route_id: route.id, user_id: user.id },
        });
        if (!existingDoc) {
            throw new NotFoundException('Seyahat evrakı bulunamadı.');
        }

        await this.documentRepo.delete({
            id: documentId,
            route_id: route.id,
            user_id: user.id,
        });

        return {
            deleted: true,
            document_id: documentId,
        };
    }
}
