# Progress and open issues

## The project at the start

The project already had a public website, a staff portal, a client portal, a PostgreSQL database and
offline storage. Most screens existed. The problems were underneath and in how they fitted together.

| Area | What was found |
| :--- | :--- |
| Set-up | `npm install` failed. There were no tests, no migrations and no proper production build |
| Money and stock | Refunds counted twice, returns re-opened debts, cash sales did not reach the till, and expired or insufficient stock could be sold |
| Bookings | Two people could take the same time. A returning client who registered got a second record |
| Security | Clinical files were open to anyone with the link. A personal address was fixed in the code as administrator. Prescription-only sales were not checked |
| Offline | A repeated edit was reported as a conflict. The browser's connection flag was trusted even with no internet |
| Design | No page addresses inside the portals, screens wider than a phone, technical wording, and 9.6 MB of photos |
| Structure | One 2,400-line server file, files named after phases, duplicate screens and APIs |
| Documents | Described a different host and older behaviour |

## Work done

| Phase | Work | State |
| :--- | :--- | :--- |
| 1–2 | Assessment, install and build fixes, server split into modules | Done |
| 3–4 | Migrations, indexes and links, sign-in, roles, private files, request limits | Done |
| 5 | Public website: navigation, pages, photos, page titles for search engines | Done, needs real photos |
| 6 | Registration, approval, more information, rejection, suspension, linking, history | Done |
| 7 | Staff portal: grouped menu, addresses, search, help, phone layout | Done |
| 8 | Animals, consultations, prescriptions, prevention, reminders, farms | Done |
| 9 | Point of sale, batches, returns, purchases, till, payments, expenses | Done |
| 10 | Client portal for phones | Done |
| 11 | Offline use: retries, conflicts, clear labels, shared devices | Done |
| 12 | Clinic, money and stock reports with filters, export and print | Done |
| 13 | Tests, keyboard use, speed | Done, see [TESTING_REPORT.md](TESTING_REPORT.md) for what was not tested |
| 14 | Hosting preparation and documentation | Done |
| 15 | Live deployment | Waiting for hosting, a database and keys |

## Open issues

| Severity | Where | Issue | What to do |
| :--- | :--- | :--- | :--- |
| High | Website | Photos look computer-made and do not show the clinic | Replace with real or licensed photos |
| High | Website | The vet's formal title and the opening hours are unconfirmed | Confirm with the clinic, then enter under Website content |
| High | Go-live | The live Firebase project and a copy of any existing database have not been tried | Follow the first-deployment steps in DEPLOYMENT_GUIDE.md |
| Medium | Payments | Mobile money and card payments are checked by staff, not with the network | Add a payment provider when the clinic has an account |
| Medium | Server | Request limits and uploads belong to one running copy | Keep one instance, or move them to shared storage first |
| Medium | Lists | History lists show the latest 100–300 entries | Use reports for older entries. Add pages if this becomes a nuisance |
| Medium | Clients, animals, products | At most 5,000 of each are loaded for choosing and offline use | Add server search to the choosers before the clinic reaches that size |
| Low | Offline | Private photos do not show without internet, and reports need a connection | Accept, or store chosen photos on the device |
| Low | Maps | Without a Google Maps key the contact page shows the address and a directions link only | Add the key |
| Low | Build tools | 8 moderate warnings in tools used only while building | Update when fixed versions are released |
| Low | Code | Some route and screen files are over 1,500 lines | Split them when next changed |
