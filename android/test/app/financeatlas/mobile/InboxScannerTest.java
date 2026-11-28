package app.financeatlas.mobile;

public final class InboxScannerTest {
    private static void check(boolean condition, String detail) {
        if (!condition) throw new AssertionError(detail);
    }

    public static void main(String[] args) {
        check(InboxScanner.supported("VM-HDFCBK-S", "INR 500.00 debited from A/c XX1049"), "Bank sender with network prefix and category suffix");
        check(InboxScanner.supported("ICICIB", "Rs. 500.00 credited to A/c XX1049"), "Bank sender without routing prefix");
        check(!InboxScanner.supported("+911234567890", "INR 500.00 debited from A/c XX1049"), "Personal sender ignored");
        check(!InboxScanner.supported("AXISBK", "Security code 221133 for INR 500 debited"), "Code alert ignored before UI");
        check(!InboxScanner.supported("SBIUPI", "INR 500.00 payment due"), "Reminder ignored before UI");
        System.out.println("Android sender, transaction, and code screening passed.");
    }
}
