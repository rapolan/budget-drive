import { apiClient } from './client';
import type { CanEarnBadges, ApiResponse, Lesson } from '@/types';

export interface NoShowAlert {
  studentId: string;
  studentName: string;
  noShowDate: string;
  notificationId: string;
}

export interface LicenseExpiryAlert {
  instructorId: string;
  instructorName: string;
  expirationDate: string;
  daysUntilExpiry: number;
  severity: 'warning' | 'danger';
}

export interface ReviewQueueLesson {
  id: string;
  studentId: string;
  studentName: string;
  instructorId: string;
  instructorName: string;
  date: string;
  startTime: string;
  endTime: string;
}

export interface ReviewQueueDay {
  date: string;
  lessons: ReviewQueueLesson[];
  overdue: boolean;
}

export interface ReviewQueueResponse {
  days: ReviewQueueDay[];
  totalCount: number;
}

export interface GettingStartedCounts {
  instructorCount: number;
  vehicleCount: number;
  studentCount: number;
  lessonCount: number;
}

export const dashboardApi = {
  getGettingStartedCounts: async () => {
    const response = await apiClient.get<ApiResponse<GettingStartedCounts>>('/dashboard/getting-started-counts');
    return response.data;
  },

  getNoShowAlerts: async () => {
    const response = await apiClient.get<ApiResponse<NoShowAlert[]>>('/dashboard/no-show-alerts');
    return response.data;
  },

  dismissAlert: async (notificationId: string) => {
    const response = await apiClient.post<ApiResponse<void>>(`/dashboard/alerts/${notificationId}/dismiss`, {});
    return response.data;
  },

  getLicenseExpiryAlerts: async () => {
    const response = await apiClient.get<ApiResponse<LicenseExpiryAlert[]>>('/dashboard/license-expiry-alerts');
    return response.data;
  },

  getReviewQueue: async () => {
    const response = await apiClient.get<ApiResponse<ReviewQueueResponse>>('/dashboard/review-queue');
    return response.data;
  },

  completeAllInDay: async (date: string) => {
    const response = await apiClient.post<CanEarnBadges<Lesson[]>>(`/dashboard/review-queue/${date}/complete-all`, {});
    return response.data;
  },
};
