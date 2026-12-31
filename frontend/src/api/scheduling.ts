import { apiClient } from './client';
import {
  InstructorAvailability,
  InstructorTimeOff,
  SchedulingSettings,
  TimeSlot,
  RankedTimeSlot,
  CreateTimeOffInput,
  FindSlotsRequest,
  FindRankedSlotsRequest,
  FindRankedSlotsResult,
  WeekDayAvailabilityInput,
  ApiResponse,
} from '@/types';

/**
 * Scheduling & Availability API
 * Phase 4A - Smart Scheduling Foundation
 */
export const schedulingApi = {
  // ===================================================================
  // INSTRUCTOR AVAILABILITY
  // ===================================================================

  /**
   * Get all availability slots for an instructor
   */
  async getInstructorAvailability(instructorId: string): Promise<InstructorAvailability[]> {
    const response = await apiClient.get<ApiResponse<InstructorAvailability[]>>(
      `/availability/instructor/${instructorId}`
    );
    return response.data.data || [];
  },

  /**
   * Get all instructors' availability (admin view)
   */
  async getAllInstructorsAvailability(): Promise<InstructorAvailability[]> {
    const response = await apiClient.get<ApiResponse<InstructorAvailability[]>>(
      '/availability/all'
    );
    return response.data.data || [];
  },

  /**
   * Save a whole week of availability in one request (the weekly grid
   * editor). Upserts at most one row per day server-side; see
   * availabilityService.setWeekAvailability for the exact semantics.
   */
  async setWeekAvailability(
    instructorId: string,
    days: WeekDayAvailabilityInput[]
  ): Promise<InstructorAvailability[]> {
    const response = await apiClient.put<ApiResponse<InstructorAvailability[]>>(
      `/availability/instructor/${instructorId}/week`,
      { days }
    );
    return response.data.data || [];
  },

  // ===================================================================
  // TIME OFF MANAGEMENT
  // ===================================================================

  /**
   * Get all time off requests for an instructor
   */
  async getInstructorTimeOff(instructorId: string): Promise<InstructorTimeOff[]> {
    const response = await apiClient.get<ApiResponse<InstructorTimeOff[]>>(
      `/availability/instructor/${instructorId}/time-off`
    );
    return response.data.data || [];
  },

  /**
   * Create a new time off request
   * Note: instructorId must be provided in the data object
   */
  async createTimeOff(data: CreateTimeOffInput & { instructorId: string }): Promise<InstructorTimeOff> {
    const { instructorId, ...timeOffData } = data;
    const response = await apiClient.post<ApiResponse<InstructorTimeOff>>(
      `/availability/instructor/${instructorId}/time-off`,
      timeOffData
    );
    return response.data.data!;
  },

  /**
   * Update a time off request
   */
  async updateTimeOff(
    id: string,
    data: Partial<CreateTimeOffInput>
  ): Promise<InstructorTimeOff> {
    const response = await apiClient.put<ApiResponse<InstructorTimeOff>>(
      `/availability/time-off/${id}`,
      data
    );
    return response.data.data!;
  },

  /**
   * Delete a time off request
   */
  async deleteTimeOff(id: string): Promise<void> {
    await apiClient.delete(`/availability/time-off/${id}`);
  },

  // ===================================================================
  // SCHEDULING SETTINGS
  // ===================================================================

  /**
   * Get scheduling settings for the tenant
   */
  async getSchedulingSettings(): Promise<SchedulingSettings> {
    const response = await apiClient.get<ApiResponse<SchedulingSettings>>(
      '/availability/settings'
    );
    return response.data.data!;
  },

  /**
   * Update scheduling settings
   */
  async updateSchedulingSettings(
    data: Partial<Omit<SchedulingSettings, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>>
  ): Promise<SchedulingSettings> {
    const response = await apiClient.put<ApiResponse<SchedulingSettings>>(
      '/availability/settings',
      data
    );
    return response.data.data!;
  },

  // ===================================================================
  // SMART SCHEDULING
  // ===================================================================

  /**
   * Find available time slots based on criteria
   */
  async findAvailableSlots(request: FindSlotsRequest): Promise<TimeSlot[]> {
    const response = await apiClient.post<ApiResponse<TimeSlot[]>>(
      '/availability/find-slots',
      request
    );
    return response.data.data || [];
  },

  /**
   * Find available time slots ranked by proximity to a pickup zip code.
   * Runs the 6D search across candidate instructors server-side and returns
   * slots sorted by proximity (closest first), then date/time.
   */
  async findRankedAvailableSlots(request: FindRankedSlotsRequest): Promise<FindRankedSlotsResult> {
    const response = await apiClient.post<
      ApiResponse<RankedTimeSlot[]> & { failedInstructors?: string[] }
    >('/availability/find-slots-ranked', request);
    return {
      slots: response.data.data || [],
      failedInstructors: response.data.failedInstructors || [],
    };
  },

};
