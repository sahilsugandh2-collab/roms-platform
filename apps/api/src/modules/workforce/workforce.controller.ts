import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { WorkforceService } from './workforce.service';

@Controller()
export class WorkforceController {
  constructor(private readonly wf: WorkforceService) {}

  // departments
  @Get('departments')
  listDepartments(@CurrentAuth() ctx: AuthContext) {
    return this.wf.listDepartments(ctx);
  }

  @Post('departments')
  createDepartment(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.createDepartment(ctx, body);
  }

  // employees
  @Get('employees')
  listEmployees(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.wf.listEmployees(ctx, query);
  }

  @Post('employees')
  createEmployee(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.createEmployee(ctx, body);
  }

  @Get('employees/:id')
  getEmployee(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.wf.getEmployee(ctx, id);
  }

  @Patch('employees/:id')
  updateEmployee(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.wf.updateEmployee(ctx, id, body);
  }

  // shifts & schedule
  @Get('shifts')
  listShifts(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.wf.listShifts(ctx, query);
  }

  @Post('shifts')
  createShift(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.createShift(ctx, body);
  }

  @Get('schedule')
  listSchedule(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.wf.listSchedule(ctx, query);
  }

  @Post('schedule')
  scheduleShift(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.scheduleShift(ctx, body);
  }

  @Delete('schedule/:id')
  removeSchedule(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.wf.removeSchedule(ctx, id);
  }

  // attendance
  @Get('attendance')
  listAttendance(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.wf.listAttendance(ctx, query);
  }

  @Post('attendance/check-in')
  checkIn(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.checkIn(ctx, body);
  }

  @Post('attendance/check-out')
  checkOut(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.checkOut(ctx, body);
  }

  @Post('attendance/mark')
  mark(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.markAttendance(ctx, body);
  }

  // leave
  @Get('leave-requests')
  listLeave(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.wf.listLeave(ctx, query);
  }

  @Post('leave-requests')
  createLeave(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.wf.createLeave(ctx, body);
  }

  @Post('leave-requests/:id/decision')
  decideLeave(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.wf.decideLeave(ctx, id, body);
  }
}
