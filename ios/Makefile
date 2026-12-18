# widgfred iOS tasks. Run from ios/.
#   make generate    generate Widgfred.xcodeproj with XcodeGen (project is git-ignored)
#   make build-sim   build app + widget extension for the simulator, unsigned
#   make test-core   run the WidgetCore unit tests on macOS

XCODEGEN ?= $(shell if [ -x ../.tools/xcodegen/bin/xcodegen ]; then echo ../.tools/xcodegen/bin/xcodegen; else command -v xcodegen; fi)
CONFIGURATION ?= Debug

.PHONY: generate build-sim test-core clean

generate:
	@test -n "$(XCODEGEN)" || { echo "xcodegen not found: install it (brew install xcodegen) or put it in ../.tools/xcodegen/bin"; exit 1; }
	$(XCODEGEN) generate --spec project.yml

build-sim:
	xcodebuild -project Widgfred.xcodeproj -scheme Widgfred -configuration $(CONFIGURATION) \
		-sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
		-derivedDataPath build CODE_SIGNING_ALLOWED=NO build

test-core:
	cd WidgetCore && swift test

clean:
	rm -rf build WidgetCore/.build
