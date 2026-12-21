import React from 'react'
import { AdminSidebar } from '../../components/AdminSidebar'
import { AdminHeader } from '../../components/AdminHeader'
import { LocationProvider } from '../../context/LocationContext'
import { AdminMetricsProvider } from '../../context/AdminMetricsContext'

export default function AuthenticatedDashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <LocationProvider>
      <AdminMetricsProvider>
        <div className="flex h-screen overflow-hidden bg-chrome-950 text-foreground font-sans">
          <AdminSidebar />
          <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
            <AdminHeader />
            <main className="flex-1 min-h-0 overflow-y-auto bg-chrome-950 p-4 sm:p-6 admin-scroller">{children}</main>
          </div>
        </div>
      </AdminMetricsProvider>
    </LocationProvider>
  )
}
