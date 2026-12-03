"use client";

import { Suspense, useEffect, useState } from "react";
import { DesktopTitlebar } from "@/components/desktop-titlebar";
import { AppFooter } from "@/components/app-footer";
import { ProfileProvider } from "@/components/profile-provider";
import { UploadQueueProvider } from "@/components/upload-queue-provider";
import { UploadProgressToast } from "@/components/upload-progress-toast";
import { Sidebar } from "@/components/sidebar";
import { ModuleGate } from "@/components/module-gate";
import { ModuleSubnav } from "@/components/module-subnav";
import { GuestBanner } from "@/components/guest-banner";
import {
  FirstTimeAppGuide,
  resetAppGuideSeenIfForced,
  shouldShowAppGuide,
} from "@/components/first-time-app-guide";
import { TrialGate } from "@/components/trial-gate";
import { LicenseProvider } from "@/components/license-provider";
import { ModuleFlagsProvider } from "@/modules/practice/flags-provider";
import { WorkspaceZoom } from "@/components/workspace-zoom";
import { CloudSetupModal } from "@/components/cloud-setup-modal";
import { PhoneLinkPrompt } from "@/components/phone-link-prompt";

/** Full app chrome — only mounted after a session is active. */
export function AuthenticatedApp({ children }: { children: React.ReactNode }) {
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    resetAppGuideSeenIfForced();
    setGuideOpen(shouldShowAppGuide());
  }, []);

  return (
    <LicenseProvider>
      <div className="flex h-screen flex-col overflow-hidden">
        <DesktopTitlebar />
        <div className="min-h-0 flex-1 overflow-hidden">
          <TrialGate>
            <ProfileProvider>
              <ModuleFlagsProvider>
                <UploadQueueProvider>
                  <div className="flex h-full overflow-hidden">
                    <Sidebar />
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      <GuestBanner />
                      <Suspense fallback={null}>
                        <ModuleSubnav />
                      </Suspense>
                      <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
                        <WorkspaceZoom>
                          <ModuleGate>{children}</ModuleGate>
                        </WorkspaceZoom>
                      </main>
                    </div>
                  </div>
                  <UploadProgressToast />
                </UploadQueueProvider>
              </ModuleFlagsProvider>
            </ProfileProvider>
          </TrialGate>
        </div>
        <AppFooter />

        {guideOpen && (
          <FirstTimeAppGuide onFinished={() => setGuideOpen(false)} />
        )}
        <CloudSetupModal />
        <PhoneLinkPrompt />
      </div>
    </LicenseProvider>
  );
}
