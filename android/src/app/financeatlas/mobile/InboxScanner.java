package app.financeatlas.mobile;

import android.content.ContentResolver;
import android.database.Cursor;
import android.provider.Telephony;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.time.Instant;
import java.util.Locale;
import java.util.regex.Pattern;

final class InboxScanner {
    private static final int MAX_MESSAGES = 60;
    private static final int MAX_VISITED = 1500;
    private static final long LOOKBACK_MS = 30L * 24 * 60 * 60 * 1000;
    private static final Pattern BANK = Pattern.compile("^(?:[A-Z0-9]{2}-)?(?:HDFCBK|HDFCBN|HDFCCC|ICICIB|ICICIT|AXISBK|AXISCR|SBICRD|SBIUPI|SBINB|KOTAKB|KOTAKP|YESBNK|INDUSB|IDFCFB|IDBIBK|PNBSMS|BOBSMS|CANBNK|UNIONB|FEDBNK|RBLBNK)(?:-[A-Z])?$");
    private static final Pattern TRANSACTION = Pattern.compile("\\b(?:debited|credited|spent|withdrawn|refunded|purchased)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern AMOUNT = Pattern.compile("(?:₹|\\bINR\\b|\\bRs\\.?)\\s*[: ]*\\d", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE = Pattern.compile("\\b(?:otp|one[- ]time\\s+(?:password|passcode|code)|(?:verification|security|authentication)\\s+code|upi\\s+pin|password|passcode)\\b", Pattern.CASE_INSENSITIVE);

    static boolean supported(String sender, String body) {
        return sender != null && body != null && body.length() <= 2000
            && BANK.matcher(sender.trim().toUpperCase(Locale.ROOT)).matches()
            && TRANSACTION.matcher(body).find() && AMOUNT.matcher(body).find() && !PRIVATE.matcher(body).find();
    }

    static JSONArray scan(ContentResolver resolver) throws JSONException {
        JSONArray matches = new JSONArray();
        String[] columns = {Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE};
        String from = String.valueOf(System.currentTimeMillis() - LOOKBACK_MS);
        try (Cursor cursor = resolver.query(Telephony.Sms.Inbox.CONTENT_URI, columns,
                Telephony.Sms.DATE + " >= ?", new String[]{from}, Telephony.Sms.DATE + " DESC")) {
            if (cursor == null) return matches;
            for (int visited = 0; visited < MAX_VISITED && matches.length() < MAX_MESSAGES && cursor.moveToNext(); visited++) {
                String body = cursor.getString(1);
                if (supported(cursor.getString(0), body)) matches.put(new JSONObject().put("body", body)
                    .put("receivedAt", Instant.ofEpochMilli(cursor.getLong(2)).toString()));
            }
        }
        return matches;
    }
}
