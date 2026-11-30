// @ts-check

/** @typedef {{exportSteps: string[], importSteps: string[], notes: string[], source: string, retrieved: string}} SiteHelp */

// Instructions for the calendar directions confirmed in channel-capabilities.js.
/** @type {Record<string, SiteHelp>} */
export const SITE_HELP = {
  airbnb: {
    exportSteps: [
      'Open “Calendar” and pick your listing.',
      'Click “Availability”.',
      'Under “Connect calendars”, choose “Connect to another website”.',
      'Copy the Airbnb calendar link.',
    ],
    importSteps: [
      'Open “Calendar” and pick your listing.',
      'Click “Availability”.',
      'Under “Connect calendars”, choose “Connect to another website”.',
      'Paste the Everyspace link into the calendar address field.',
      'Name the calendar and click “Add calendar”.',
    ],
    notes: [
      'Airbnb requires an import link ending in .ics.',
      'Airbnb reads connected calendars every 3 hours.',
    ],
    source: 'https://www.airbnb.com/help/article/99',
    retrieved: '2026-11-29',
  },
  vrbo: {
    exportSteps: [
      'Open your listing in the Vrbo Owner Dashboard.',
      'Choose “Calendar” from the menu.',
      'In “Settings”, open the “Availability” tab.',
      'Under “Calendar sync”, select “Connect calendars”.',
      'Choose “Export calendar” and click “Copy URL”.',
    ],
    importSteps: [
      'Open your listing in the Vrbo Owner Dashboard.',
      'Choose “Calendar” from the menu.',
      'Open the “Availability” tab.',
      'Under “Connected calendars”, select “Connect calendars”.',
      'Enter “Everyspace” as the calendar name.',
      'Paste the Everyspace link into “Calendar link” and click “Save”.',
    ],
    notes: [
      'Vrbo accepts up to five imported calendars per property.',
      'Vrbo requires an HTTPS iCal link.',
      'If you manage your listing through other software, set up calendar sync there.',
      'Vrbo documents a 30-minute sync interval in its Owner app guide.',
    ],
    source: 'https://help.vrbo.com/articles/How-do-I-import-my-iCal-or-Google-calendar',
    retrieved: '2026-11-29',
  },
  booking_com: {
    exportSteps: [
      'Open “Rates & Availability” in the Extranet.',
      'Choose “Sync calendars”.',
      'Click “Add calendar connection” for the room or unit you want to connect.',
      'Choose “Skip to export”.',
      'Give the connection a name.',
      'Click “Copy link”.',
    ],
    importSteps: [
      'Open “Rates & Availability” in the Extranet.',
      'Choose “Sync calendars”.',
      'Click “Add calendar connection” for the room or unit you want to connect.',
      'Paste the Everyspace link as the external calendar link.',
      'Name the connection and click “Next step”.',
      'Click “Done”.',
    ],
    notes: [
      'Calendar sync requires an “Open/Bookable” property.',
      'Your Extranet account needs “Rates & Availability” permission.',
      'The property can have up to 20 room types with at most one unit per type.',
      'Calendar sync is available to properties without a Connectivity provider.',
      'Booking.com reads connected calendars every 2 hours.',
    ],
    source: 'https://partner.booking.com/en-us/help/rates-availability/extranet-calendar/how-synchronize-your-calendars-across-channels',
    retrieved: '2026-11-29',
  },
  swimply: {
    exportSteps: [
      'Open “Calendar” on the Swimply website.',
      'Click “Availability”.',
      'Choose “Sync to external calendar”.',
      'Copy the Swimply iCalendar link.',
    ],
    importSteps: [
      'Open “Calendar” on the Swimply website.',
      'Click “Availability”.',
      'Choose “Sync to external calendar”.',
      'Paste the Everyspace link in the iCalendar import area.',
    ],
    notes: [],
    source: 'https://swimply.zendesk.com/hc/en-us/articles/30133735282451-Syncing-Calendar',
    retrieved: '2026-11-29',
  },
  peerspace: {
    exportSteps: [
      'Open “Calendar” and choose your space from the list at the top left.',
      'Click “Share Calendar” at the top right.',
      'Copy the Peerspace calendar link.',
    ],
    importSteps: [
      'Open “Calendar” and choose your space from the list at the top left.',
      'Click “Get Started” on the left.',
      'Click “Continue”.',
      'Choose “Import iCalendar (iCal) URL”.',
      'Name the calendar and paste the Everyspace link as the calendar address.',
      'Click “Import Calendar”.',
    ],
    notes: [],
    source: 'https://support.peerspace.com/en/articles/10119392-how-to-sync-google-icloud-office-365-exchange-or-outlook#h_d75ec5222a',
    retrieved: '2026-11-29',
  },
  hipcamp: {
    exportSteps: [
      'Open “Calendar” on a desktop.',
      'Under “Options”, choose “Sync external calendars”.',
      'Click “+Add Calendar”.',
      'Choose the site you want to connect and give the calendar a name.',
      'Under “Export Link”, click “Copy”.',
    ],
    importSteps: [
      'Open “Calendar” on a desktop.',
      'Under “Options”, choose “Sync external calendars”.',
      'Click “+Add Calendar”.',
      'Choose the site you want to connect and give the calendar a name.',
      'Paste the Everyspace link into “Import Link”.',
      'Click “Save”.',
    ],
    notes: [
      'Hipcamp offers calendar sync on desktop for live listings.',
      'Hipcamp checks connected calendars just before a new Hipcamp booking.',
    ],
    source: 'https://support.hipcamp.com/hc/en-us/articles/360038626712-Can-I-sync-my-Hipcamp-calendar-with-multiple-other-calendars-Desktop',
    retrieved: '2026-11-29',
  },
  outdoorsy: {
    exportSteps: [
      'In the Host Dashboard, open the “Calendar” tab.',
      'Find “Calendar sync” and click “Copy URL”.',
    ],
    importSteps: [],
    notes: [
      'Set up calendar sync on the Outdoorsy website.',
      'Outdoorsy supports imports from Airbnb, RVshare, RVezy, Hipcamp, Newbook, Vrbo, Turo and Hostaway.',
      'Outdoorsy reads supported imported calendars every 2 hours.',
    ],
    source: 'https://support.outdoorsy.com/hc/en-us/articles/37985661024027-What-is-calendar-sync-How-does-it-work',
    retrieved: '2026-11-29',
  },
  rvshare: {
    exportSteps: [
      'Choose “Calendar” from the left menu.',
      'If you have more than one RV, click “Update Calendar” for the listing you want to connect.',
      'Click “Export Listing Link” to copy the calendar link.',
    ],
    importSteps: [
      'Open “Calendar” and pick the listing you want to connect.',
      'Choose “Calendar Sync” from the menu on the right.',
      'Enter “Everyspace” as the name and paste the Everyspace link as the URL.',
      'Click “Add Calendar”.',
    ],
    notes: [
      'RVshare reads connected calendars every 24 hours.',
    ],
    // The export guide links to this import guide under Related Articles.
    // https://rvshare.my.site.com/s/article/Can-I-connect-external-calendars-to-my-RVshare-listing-calendar
    source: 'https://rvshare.my.site.com/s/article/How-do-I-sync-my-RVshare-calendar-with-another-calendar',
    retrieved: '2026-11-29',
  },
};

/**
 * Find the verified calendar instructions for a channel.
 * @param {string} channel
 * @returns {SiteHelp | null}
 */
export function helpFor(channel) {
  return typeof channel === 'string' && Object.hasOwn(SITE_HELP, channel) ? SITE_HELP[channel] : null;
}
