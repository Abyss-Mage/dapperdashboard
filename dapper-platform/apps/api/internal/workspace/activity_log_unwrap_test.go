package workspace

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// error404 #180: the SMTP test extends its write deadline through the activity-log wrapper; without Unwrap that silently failed.
func TestStatusRecorderAllowsWriteDeadline(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := http.NewResponseController(&statusRecorder{ResponseWriter: w}).SetWriteDeadline(time.Now().Add(time.Minute)); err != nil {
			t.Error("write deadline not reachable through statusRecorder:", err)
		}
	}))
	defer srv.Close()
	if _, err := http.Get(srv.URL); err != nil {
		t.Fatal(err)
	}
}
