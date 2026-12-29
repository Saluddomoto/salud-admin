// 全員の予定を編集・削除できる人（管理者と、下の4人）
const SCHEDULE_EDITOR_IDS = [
  '488407d5-a0d2-4c49-a4ac-93fac2bbaab8', // 堂本
  'df64943f-51dc-4a2f-835a-71a550feeab8', // 栗原
  'e3728f26-0ed5-49b7-b3d9-1dd82c768674', // 和家
  'f91ce16b-e9ff-43a9-bd7f-08477e90a1f5', // 檜原
]

export function canEditAllSchedules(userId: string, role: string | null): boolean {
  return role === 'admin' || SCHEDULE_EDITOR_IDS.includes(userId)
}
