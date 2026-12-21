import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { TasksService } from './tasks.service';

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.tasks.list(ctx, query);
  }

  @Post()
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.tasks.create(ctx, body);
  }

  @Get(':id')
  get(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.tasks.get(ctx, id);
  }

  @Patch(':id')
  update(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.update(ctx, id, body);
  }

  @Delete(':id')
  remove(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.tasks.remove(ctx, id);
  }

  @Post(':id/actions')
  action(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.action(ctx, id, body);
  }

  @Post(':id/comments')
  addComment(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.addComment(ctx, id, body);
  }

  @Post(':id/attachments')
  addAttachment(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: any) {
    return this.tasks.addAttachment(ctx, id, body);
  }
}
