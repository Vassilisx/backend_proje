import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { CommentQueryDto } from './dto/comment-query.dto';
import { CommentsService } from './comments.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

@UseGuards(JwtAccessGuard, PermissionsGuard)
@Controller('comments')
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @RequirePermissions(PERMISSIONS.COMMENTS.CREATE)
  @Post()
  create(
    @Body() dto: CreateCommentDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.commentsService.create(dto, currentUser);
  }

  @RequirePermissions(PERMISSIONS.COMMENTS.READ)
  @Get()
  findAll(@Query() query: CommentQueryDto) {
    return this.commentsService.findAll(query);
  }

  @RequirePermissions(PERMISSIONS.COMMENTS.READ)
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.commentsService.findOne(id);
  }

  @RequireAnyPermissions(
    PERMISSIONS.COMMENTS.UPDATE_ANY,
    PERMISSIONS.COMMENTS.UPDATE_OWN,
  )
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCommentDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.commentsService.update(id, dto, currentUser);
  }

  @RequireAnyPermissions(
    PERMISSIONS.COMMENTS.DELETE_ANY,
    PERMISSIONS.COMMENTS.DELETE_OWN,
  )
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.commentsService.remove(id, currentUser);
  }
}
