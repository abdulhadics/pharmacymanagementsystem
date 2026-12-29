# User guide (short)

For the pharmacy staff. Each role sees only its own menu items.

## Signing in

1. Open the shortcut on the desktop (or `http://MAIN-PC:3000`).
2. Enter your username and password.
3. **This computer is:** choose your counter (Counter 1 or Counter 2). The computer remembers it.
   Choose "Back office" only on a computer that does not make bills.
4. If you leave the screen for 15 minutes it locks. Just sign in again; nothing is lost except a bill you had not saved.

## Making a bill (POS) — keyboard only

| Key | Does |
| --- | --- |
| **Scan** or type a name, then **Enter** | Adds the medicine (brand, generic name or barcode) |
| **↑ ↓** | Choose a search result, or (with an empty search box) choose a bill line |
| **+ / −** | Change the quantity of the chosen line |
| **Del** | Remove the chosen line |
| **F4** | Choose a customer (needed for udhaar) |
| **F8** | Bill discount (type `50` for Rs 50 or `5%`) |
| **F9** | Cash received |
| **F10** | Save and print |
| **F6 / F7** | Hold this bill / bring back a held bill |
| **Ctrl + Del** | Clear the bill |

- To sell **loose tablets**, change the line's unit from Strip/Box to Tablet. Stock goes down by the right number automatically.
- The system picks the batch that **expires first**. Expired stock is never sold.
- **Card:** type the card amount, or press "All by card". **Udhaar:** choose the customer (F4), then "Rest on udhaar" or type the amount.
  The customer's balance and the new balance are shown before you save.
- If the bill goes over the customer's credit limit you are asked to confirm.
- If a **red banner** says the connection is lost, the bill cannot be saved. Check the cable or Wi-Fi. When the banner goes, press F10 again.
  A bill is never saved twice.
- If the other counter sold the last stock a moment before you, the screen says which item is short. Change the quantity and save again.

## Returns and reprints (Pharmacist and Admin)

**Bills & returns** → find the bill → **Reprint** or open it → enter how many of each item come back → choose cash, card or
"credit to customer account" → **Process return**. Items go back to the same batch they were sold from. A return slip prints.

## Udhaar payments

**Customers** → open the customer → **Receive payment** → amount and method → a receipt prints showing the new balance.
A wrong payment is not edited: Admin presses **Reverse** next to it and writes the reason.

## Receiving stock (Pharmacist and Admin)

**Purchases → Receive purchase** → choose the supplier, type the invoice number and date → scan or search each medicine →
enter batch number, expiry (MM/YYYY), quantity, free bonus quantity and cost → **Receive purchase**.
To send stock back (expired, damaged): open the invoice or the supplier and use **Return to supplier**.

## Stock problems

On a medicine's page, **Stock adjustment**: choose the batch, Remove, the reason (damaged, expired, lost) and quantity.
Only "Count correction" can add stock. Every adjustment is recorded with your name.

## Reports

**Reports** → choose one → pick the dates → **PDF**, **Excel**, **CSV** or **Print**.

## Admin only

- **Settings → Pharmacy:** name, address, licence, receipt footer, near-expiry days, idle lock time, discount limits, loose price rounding, credit-limit rule.
- **Settings → Users:** add users, change roles, deactivate, reset passwords.
- **Settings → Counters & printers:** receipt width (58 / 80 mm).
- **Settings → Backup & restore:** backups run every night by themselves. "Back up now", copy a backup to a USB drive, or restore.
  Restoring replaces all data with the backup; a safety copy of the current data is made first.
- **Settings → Import:** load the medicine list and opening stock from Excel.
- **Settings → Audit log:** who signed in, changed prices, adjusted stock, made returns, and more.
