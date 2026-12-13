import { redirect } from 'next/navigation'

export default function LegacyProcurementRedirectPage() {
  redirect('/inbound?tab=po')
}
