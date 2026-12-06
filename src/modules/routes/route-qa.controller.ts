import {
    Body,
    Controller,
    Get,
    Param,
    Patch,
    Post,
    Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import {
    AnswerRouteQuestionDto,
    CreateRouteQuestionDto,
    UpdateRouteQaSettingsDto,
    UserQuestionsQueryDto,
} from './dto/routes.dto';
import { RouteQaService } from './services/route-qa.service';

@ApiTags('Routes')
@Controller('routes')
export class RouteQaController {
    constructor(private readonly routeQaService: RouteQaService) {}

    @ApiBearerAuth('bearer')
    @Get('qa/me')
    @ApiOperation({
        summary:
            'Kullanıcının kendi profilindeki "Soru & Cevap (Q&A)" sekmesi: Rotalarına sorulan tüm soruları getir',
    })
    getMyReceivedQuestions(
        @CurrentUser() user: User,
        @Query() query: UserQuestionsQueryDto,
    ) {
        return this.routeQaService.getMyReceivedQuestions(user, query);
    }

    @ApiBearerAuth('bearer')
    @Patch('qa/:questionId/answer')
    @ApiOperation({
        summary:
            'Kullanıcının kendi profilindeki Soru & Cevap (Q&A) sekmesinden sorulan bir soruyu cevaplaması',
    })
    answerRouteQuestion(
        @CurrentUser() user: User,
        @Param('questionId') questionId: string,
        @Body() dto: AnswerRouteQuestionDto,
    ) {
        return this.routeQaService.answerRouteQuestion(user, questionId, dto);
    }

    @Public()
    @Get(':id/questions')
    @ApiOperation({
        summary:
            'İlgili rotaya sorulan Soru & Cevap (Q&A) kayıtlarını listele (Public)',
    })
    getRouteQuestions(@Param('id') routeId: string) {
        return this.routeQaService.getRouteQuestions(routeId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/questions')
    @ApiOperation({
        summary:
            'Rotaya soru sor (Rota sahibi Q&A özelliğini kapattıysa izin verilmez)',
    })
    askRouteQuestion(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: CreateRouteQuestionDto,
    ) {
        return this.routeQaService.askRouteQuestion(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Patch(':id/qa-settings')
    @ApiOperation({
        summary:
            'Rota sahibinin kendi profilinden ilgili rotanın Q&A (Soru & Cevap) özelliğini açıp kapatması',
    })
    updateRouteQaSettings(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: UpdateRouteQaSettingsDto,
    ) {
        return this.routeQaService.updateRouteQaSettings(user, routeId, dto);
    }
}
