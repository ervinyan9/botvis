//go:build darwin

package shell

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa -framework WebKit

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

static void botvisEnableWebViewPiPInSubviews(NSView *view) {
	if (view == nil) {
		return;
	}
	if ([view isKindOfClass:[WKWebView class]]) {
		WKWebView *webView = (WKWebView *)view;
		WKPreferences *prefs = webView.configuration.preferences;
		SEL sel = NSSelectorFromString(@"_setAllowsPictureInPictureMediaPlayback:");
		if (prefs != nil && [prefs respondsToSelector:sel]) {
			((void (*)(id, SEL, BOOL))objc_msgSend)(prefs, sel, YES);
		}
		return;
	}
	for (NSView *sub in view.subviews) {
		botvisEnableWebViewPiPInSubviews(sub);
	}
}

static void botvisEnableMacOSWebViewPictureInPicture(void) {
	if (NSApp == nil) {
		return;
	}
	dispatch_async(dispatch_get_main_queue(), ^{
		if (NSApp == nil) {
			return;
		}
		for (NSWindow *win in [NSApp windows]) {
			botvisEnableWebViewPiPInSubviews(win.contentView);
		}
	});
}
*/
import "C"

// enableMacOSWebViewPictureInPicture turns on HTML5 Picture-in-Picture support in macOS WKWebView
// instances, where WebKit disables _allowsPictureInPictureMediaPlayback by default.
func enableMacOSWebViewPictureInPicture() {
	C.botvisEnableMacOSWebViewPictureInPicture()
}
