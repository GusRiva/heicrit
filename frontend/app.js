const API_PORT = new URLSearchParams(window.location.search).get('apiPort') || '5000';
const API_BASE = `http://127.0.0.1:${API_PORT}/api`;

// Reading types that only make sense at an emended lemma (docs/data.md).
const EMENDATION_MARKERS = ['hc:CorrectionVariant', 'hc:BaseTextSupportingVariant'];

class HeiCritApp {
    constructor() {
        this.currentFile = null;
        this.textarea = null;
        this.highlightCode = null;
        this.apparatusData = null;
        this.synopticMapData = null;
        this.synopticMapFile = null; // Absolute path to synoptic map XML file
        this.mainTextData = null; // Store main text data
        this.leithsInfo = null; // Store leiths-info with siglum
        this.witnessOrder = []; // Store witness order from apparatus listWit
        this.witnessMapping = {}; // Store witness-to-prefix mapping from apparatus
        this.projectFiles = new Map(); // Store all project files
        
        // Tab management
        this.tabs = new Map(); // Store tab data: id -> {type, title, content, data}
        this.activeTabId = null;
        this.nextTabId = 1;
        
        // Entry creation mode
        this.creationMode = false;
        this.currentReadingGroup = 'lemma';
        this.selectedTokens = {
            lemma: [],
            'reading-1': []
        };
        // Whole-verse selections (clicking a row's siglum), per reading
        // group: [{ witnessId, prefix, lineToken }], lineToken being the
        // row's synoptic token ("h3:l_5", or "h3:right(l_4)" for a verse the
        // witness lacks). Kept across navigation, so a span of verses is
        // built by selecting the verse at each location.
        this.selectedVerses = {};
        this.nextReadingGroupIndex = 2;
        // New-format only: holds 'hc:TranspositionVariant' for a reading
        // group put into transposition (ordered-selection) mode, absent/empty
        // otherwise (Addition/Omission/Substitution are auto-detected). In
        // transposition mode, the lemma is selected normally and each
        // reading group's tokens are numbered by click order per witness -
        // see updateTranspositionNumbering/buildTranspositionSavePayload.
        this.selectedReadingAna = {};
        this.selectedMainWitness = {};
        // Whether the current lemma selection contains a base-text emendation
        // or a regularized word division (see refreshLemmaEmendation). Only
        // then are the emendation markers offered in the variant-type select.
        this.lemmaIsEmendation = false;
        // A word division or a surplus may be saved without readings
        // ("vertribe] ver tribe Bn", "des] des des Bn").
        this.lemmaAllowsNoReadings = false;
        this.lemmaEmendationRequest = 0;

        // Project tracking for save functionality
        this.currentProjectDirectory = null;
        this.currentApparatusFile = null;
        this.currentBaseTextPath = null;

        // Punctuation editing (Base Text panel "Edit Punctuation" toggle)
        this.punctuationEditMode = false;
        this.punctuationEditTabId = null;
        this.punctContainers = null; // Map<container_id, {container_id, signature, tokens, boundaries}>
        this.mainTextDataStale = false; // true once a punctuation edit has been saved but mainTextData hasn't been resynced yet
        this._activePunctPicker = null;
        this._punctPickerOutsideHandler = null;
        
        // Store bound event handlers for proper removal
        this.tokenClickHandler = null;
        this.delegationHandler = null;

        // Loading-popup step tracking - see showLoadingPopup/updateLoadingStep.
        // A loading sequence can call showLoadingPopup() more than once (e.g.
        // to hide it behind a file-picker popup and then bring it back), and
        // each call rebuilds the step list from scratch - these track which
        // steps to show and which are already completed so a rebuild doesn't
        // lose earlier progress marks. Reset at the start of each independent
        // loading sequence (processProjectDirectory, switchApparatusFile).
        this.activeLoadingSteps = null;
        this.completedLoadingSteps = new Set();

        this.init();
    }

    init() {
        this.bindEvents();
        this.setupElectronMenu();
        this.updateStatus('Ready');
    }

    // When running inside Electron, main.js installs a native File/Edit menu
    // (see electron/main.js's createMenu) that duplicates the HTML
    // navbar dropdown below - hide the HTML one and route native menu
    // clicks (relayed through electron/preload.js) to the same methods the
    // HTML buttons already call. The plain-browser/web deployment has no
    // window.electronAPI, so it keeps the HTML dropdown as its only menu.
    setupElectronMenu() {
        if (!window.electronAPI?.isElectron) return;

        document.querySelector('.navbar-left')?.style.setProperty('display', 'none');
        document.querySelector('.navbar')?.style.setProperty('display', 'none');

        const menuActions = {
            'open-project-directory': () => this.openProjectDirectory(),
            'switch-apparatus-file': () => this.switchApparatusFile(),
            'open-file': () => this.openFile(),
            'save-as-file': () => this.saveAsFile(),
            'save-file': () => this.saveFile(),
            'apparatus-introduction': () => this.openIntroductionDialog(),
            'verse-transpositions': () => this.openVerseTranspositionsDialog()
        };
        window.electronAPI.onMenuAction((action) => menuActions[action]?.());
    }

    // The user guide (help.html) in a small separate window: a native one
    // under Electron (electron/main.js's openHelpWindow), a popup otherwise.
    openHelp() {
        if (window.electronAPI?.openHelp) {
            window.electronAPI.openHelp();
            return;
        }
        const popup = window.open('help.html', 'heicrit-help', 'width=760,height=720');
        popup?.focus();
    }

    // Tab Management Methods
    createTab(type, title, content = null, data = null) {
        const tabId = `tab-${this.nextTabId++}`;
        const tab = {
            id: tabId,
            type: type, // 'project', 'file'
            title: title,
            content: content,
            data: data,
            listeners: [] // Store event listeners for proper cleanup
        };
        
        this.tabs.set(tabId, tab);
        
        // Clear empty workspace when creating first tab
        const tabContent = document.getElementById('tabContent');
        const emptyWorkspace = tabContent.querySelector('.empty-workspace');
        if (emptyWorkspace) {
            emptyWorkspace.remove();
        }
        
        this.renderTabs();
        this.switchToTab(tabId);
        return tabId;
    }

    closeTab(tabId) {
        if (!this.tabs.has(tabId)) return;
        
        const tab = this.tabs.get(tabId);
        
        // Clean up stored event listeners to prevent memory leaks
        if (tab && tab.listeners) {
            tab.listeners.forEach(listener => {
                listener.target.removeEventListener(listener.event, listener.handler);
            });
        }
        
        this.tabs.delete(tabId);
        
        // Remove tab panel
        const panel = document.getElementById(`panel-${tabId}`);
        if (panel) panel.remove();
        
        // If this was the active tab, switch to another
        if (this.activeTabId === tabId) {
            const remainingTabs = Array.from(this.tabs.keys());
            if (remainingTabs.length > 0) {
                this.switchToTab(remainingTabs[0]);
            } else {
                this.activeTabId = null;
                this.showEmptyWorkspace();
            }
        }
        
        this.renderTabs();
    }

    switchToTab(tabId) {
        if (!this.tabs.has(tabId)) return;
        
        // Hide all tab panels
        document.querySelectorAll('.tab-panel').forEach(panel => {
            panel.classList.remove('active');
        });
        
        // Show target panel
        let panel = document.getElementById(`panel-${tabId}`);
        let isNewPanel = false;
        if (!panel) {
            panel = this.createTabPanel(tabId);
            isNewPanel = true;
        }
        panel.classList.add('active');
        
        this.activeTabId = tabId;
        this.renderTabs();
        
        // Only setup tab content when panel is first created
        if (isNewPanel) {
            const tab = this.tabs.get(tabId);
            this.setupTabContent(tab);
        }
    }

    // Colored square emoji matching .selected-lemma / .selected-reading-N in
    // styles.css, so dropdown options show at a glance which highlight color
    // a group corresponds to (native <option> elements can't hold styled
    // <span>s, so the color has to come from the glyph itself).
    getReadingGroupLabel(group) {
        if (group === 'lemma') return '🟩 Lemma';
        const match = group.match(/reading-(\d+)/);
        if (!match) return group;
        const number = parseInt(match[1], 10);
        const colorEmojis = ['🟧', '🟪', '🟦', '🟥', '🟫', '🟨'];
        const emoji = colorEmojis[(number - 1) % colorEmojis.length];
        return `${emoji} Reading ${number}`;
    }

    createTabPanel(tabId) {
        const tab = this.tabs.get(tabId);
        const panel = document.createElement('div');
        panel.id = `panel-${tabId}`;
        panel.className = 'tab-panel';
        
        if (tab.type === 'project') {
            panel.innerHTML = `
                <!-- Apparatus Display Container -->
                <div class="view-container apparatus-container">
                    <div class="apparatus-layout">
                        <div class="text-panel">
                            <div class="main-text-header">
                                <h3 id="main-text-heading-${tabId}">Base Text</h3>
                                <button type="button" class="edit-punctuation-btn" id="edit-punctuation-btn-${tabId}">Edit Punctuation</button>
                            </div>
                            <div id="main-text-content-${tabId}"></div>
                        </div>
                        <div class="apparatus-panel">
                            <div class="apparatus-header-controls">
                                <h3>Critical Apparatus</h3>
                                <div class="apparatus-navigation" style="display: none;" id="apparatus-navigation-${tabId}">
                                    <button class="nav-button apparatus-prev" data-tab="${tabId}">← Previous</button>
                                    <span class="entry-counter apparatus-counter" id="apparatus-counter-${tabId}">1 / 1</span>
                                    <button class="nav-button apparatus-next" data-tab="${tabId}">Next →</button>
                                    
                                    <div class="goto-controls">
                                        <span>Go to:</span>
                                        <input type="text" class="goto-input apparatus-goto-input" data-tab="${tabId}" placeholder="loc">
                                        <button class="goto-button apparatus-goto-button" data-tab="${tabId}">Go</button>
                                    </div>
                                </div>
                            </div>
                            
                            <div class="apparatus-content" id="apparatus-content-${tabId}">
                                <p>No apparatus entries loaded</p>
                            </div>
                            
                            <div class="apparatus-details">
                                <div class="apparatus-details-header">
                                    <div class="apparatus-details-title">
                                        <h4>Location Details</h4>
                                        <div class="apparatus-toolbar">
                                            <button id="new-variant-btn-${tabId}" class="apparatus-btn">New Entry</button>
                                            <button id="edit-variant-btn-${tabId}" class="apparatus-btn" style="display: none;">Edit Entry</button>
                                            <button id="cancel-variant-btn-${tabId}" class="apparatus-btn apparatus-btn-cancel" style="display: none;">Cancel</button>
                                            <button id="delete-variant-btn-${tabId}" class="apparatus-btn" style="display: none;">Delete Entry</button>
                                            <select id="reading-group-select-${tabId}" class="reading-group-select" style="display: none;">
                                                <option value="lemma">${this.getReadingGroupLabel('lemma')}</option>
                                                <option value="reading-1">${this.getReadingGroupLabel('reading-1')}</option>
                                                <option value="new-group">+ New reading group</option>
                                            </select>
                                            <select id="reading-ana-select-${tabId}" class="reading-ana-select" style="display: none;">
                                                <option value="">Addition / Omission / Substitution (auto)</option>
                                                <option value="hc:CorrectionVariant">Source of emendation</option>
                                                <option value="hc:BaseTextSupportingVariant">Supports uncorrected base text</option>
                                                <option value="hc:TranspositionVariant">Transposition</option>
                                            </select>
                                            <select id="reading-main-select-${tabId}" class="reading-main-select" style="display: none;"
                                                    title="Main witness: the reading's text is taken from it, and its siglum is listed first"></select>
                                        </div>
                                    </div>
                                </div>
                                <div id="apparatus-details-content-${tabId}">
                                    Click on a location number to see details
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (tab.type === 'file') {
            panel.innerHTML = `
                <!-- Recreate original working structure -->
                <div id="xml-editor-container-${tabId}" class="xml-editor-container" style="position: relative; width: 100%; height: 100%;">
                    <textarea id="editor-textarea-${tabId}" class="editor-textarea" placeholder="Open or create a file to start editing..." spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off"></textarea>
                    <pre id="editor-highlight-${tabId}" class="editor-highlight"><code id="editor-code-${tabId}" class="language-xml"></code></pre>
                </div>
            `;
        } else if (tab.type === 'synoptic-editor') {
            panel.innerHTML = `
                <div class="synoptic-editor-container">
                    <div class="synoptic-editor-toolbar">
                        <button class="apparatus-btn" id="save-synoptic-btn-${tabId}">Save</button>
                        <button class="apparatus-btn apparatus-btn-secondary" id="add-row-btn-${tabId}">+ Add Row</button>
                        <span class="synoptic-editor-pagination">
                            <button class="apparatus-btn apparatus-btn-secondary" id="synoptic-prev-page-${tabId}">&lt; Prev</button>
                            <span class="synoptic-page-label" id="synoptic-page-label-${tabId}"></span>
                            <button class="apparatus-btn apparatus-btn-secondary" id="synoptic-next-page-${tabId}">Next &gt;</button>
                        </span>
                        <span class="synoptic-editor-status" id="synoptic-editor-status-${tabId}"></span>
                    </div>
                    <div class="synoptic-table-wrapper" id="synoptic-table-wrapper-${tabId}"></div>
                </div>
            `;
        }

        document.getElementById('tabContent').appendChild(panel);
        return panel;
    }

    setupTabContent(tab) {
        if (tab.type === 'file') {
            // Setup editor for file tab
            const textarea = document.getElementById(`editor-textarea-${tab.id}`);
            const highlightCode = document.getElementById(`editor-code-${tab.id}`);
            
            if (textarea && tab.content) {
                textarea.value = tab.content;
                
                // Check file size and show popup if highlighting is disabled
                const fileSize = tab.content.length;
                const SIZE_THRESHOLD = 2000 * 1024; // 2MB threshold (matching updateHighlighting)
                
                if (fileSize > SIZE_THRESHOLD) {
                    // Show popup notification about disabled highlighting
                    this.showHighlightingDisabledPopup(fileSize);
                }
                
                // Apply highlighting (will be conditional based on file size)
                this.updateHighlighting(textarea, highlightCode);
                this.setupEditorEvents(textarea, highlightCode, tab.id);
            }
        } else if (tab.type === 'project') {
            // Setup project view
            this.setupProjectTabEvents(tab.id);
            if (tab.data) {
                this.loadProjectDataIntoTab(tab.id, tab.data);
            }
        } else if (tab.type === 'synoptic-editor') {
            if (tab.data) {
                this.renderSynopticTable(tab.id, tab.data);
            }
            this.setupSynopticEditorEvents(tab.id);
        }
    }

    renderTabs() {
        const tabList = document.getElementById('tabList');
        tabList.innerHTML = '';
        
        for (const [tabId, tab] of this.tabs) {
            const tabElement = document.createElement('div');
            tabElement.className = `tab ${this.activeTabId === tabId ? 'active' : ''}`;
            tabElement.innerHTML = `
                <span class="tab-title">${tab.title}</span>
                <button class="tab-close" data-tab-id="${tabId}">×</button>
            `;
            
            tabElement.addEventListener('click', (e) => {
                if (!e.target.classList.contains('tab-close')) {
                    this.switchToTab(tabId);
                }
            });
            
            tabElement.querySelector('.tab-close').addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeTab(tabId);
            });
            
            tabList.appendChild(tabElement);
        }
    }

    showEmptyWorkspace() {
        document.getElementById('tabContent').innerHTML = `
            <div class="empty-workspace">
                <p>No files or projects open</p>
                <p>Use <strong>File → Open Project Directory</strong> or <strong>File → Open File</strong> to get started</p>
            </div>
        `;
    }

    setupEditorEvents(textarea, highlightCode, tabId) {
        if (!textarea || !highlightCode) return;
        
        // Prevent duplicate event listeners
        if (textarea.dataset.eventsSetup) return;
        textarea.dataset.eventsSetup = 'true';

        // Get tab reference to store listeners
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        // Debounce highlighting updates for better performance
        let highlightTimer;
        const debouncedHighlight = () => {
            clearTimeout(highlightTimer);
            highlightTimer = setTimeout(() => {
                this.updateHighlighting(textarea, highlightCode);
            }, 16); // ~60fps refresh rate
        };

        // Enhanced scroll synchronization
        const syncScrollNow = () => this.syncScroll(textarea, highlightCode);

        // Add event listeners
        textarea.addEventListener('input', debouncedHighlight);
        textarea.addEventListener('scroll', syncScrollNow);
        textarea.addEventListener('input', syncScrollNow);
        textarea.addEventListener('keyup', syncScrollNow);
        
        // Store window resize listener reference for cleanup
        const resizeListener = () => syncScrollNow();
        window.addEventListener('resize', resizeListener);
        tab.listeners.push({
            target: window,
            event: 'resize',
            handler: resizeListener
        });

        const keydownHandler = (e) => {
            // Handle tab key for indentation
            if (e.key === 'Tab') {
                e.preventDefault();
                this.insertTab(textarea, highlightCode);
            }
        };
        textarea.addEventListener('keydown', keydownHandler);
    }

    setupProjectTabEvents(tabId) {
        // Setup navigation events for this specific project tab
        const prevBtn = document.querySelector(`button[data-tab="${tabId}"].apparatus-prev`);
        const nextBtn = document.querySelector(`button[data-tab="${tabId}"].apparatus-next`);
        const gotoBtn = document.querySelector(`button[data-tab="${tabId}"].apparatus-goto-button`);
        const gotoInput = document.querySelector(`input[data-tab="${tabId}"].apparatus-goto-input`);

        if (prevBtn) {
            prevBtn.addEventListener('click', () => this.showPreviousEntry(tabId));
        }
        if (nextBtn) {
            nextBtn.addEventListener('click', () => this.showNextEntry(tabId));
        }
        if (gotoBtn) {
            gotoBtn.addEventListener('click', () => this.goToLocNumber(tabId));
        }
        if (gotoInput) {
            gotoInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    this.goToLocNumber(tabId);
                }
            });
        }

        const editPunctuationBtn = document.getElementById(`edit-punctuation-btn-${tabId}`);
        if (editPunctuationBtn) {
            editPunctuationBtn.addEventListener('click', () => this.togglePunctuationEditMode(tabId));
        }

        // Add click handler for subentries to make them active
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (tabPanel) {
            tabPanel.addEventListener('click', (e) => {
                if (this.punctuationEditMode && this.punctuationEditTabId === tabId) {
                    const markEl = e.target.closest('.punct-mark[data-occurrence]');
                    if (markEl) {
                        this.openPunctuationPicker(tabId, markEl, 'mark');
                        return;
                    }
                    const slotEl = e.target.closest('.punct-slot');
                    if (slotEl) {
                        this.openPunctuationPicker(tabId, slotEl, 'slot');
                        return;
                    }
                }

                const siglumEl = e.target.closest('.apparatus-siglum.clickable[data-witness-id]');
                if (siglumEl) {
                    e.stopPropagation();
                    this.setMainWitness(tabId, siglumEl);
                    return;
                }

                const subentry = e.target.closest('.classical-subentry[data-subentry-index]');
                if (subentry) {
                    const subentryIndex = parseInt(subentry.getAttribute('data-subentry-index'));
                    const corresp = subentry.getAttribute('data-corresp');
                    this.setActiveSubentry(tabId, corresp, subentryIndex);
                }

                const noteMarker = e.target.closest('.syn-note-marker[data-note-text]');
                if (noteMarker) {
                    this.showNotePopup(noteMarker.getAttribute('data-note-text'));
                }

                const diplomaticToggle = e.target.closest('.syn-diplomatic-toggle');
                if (diplomaticToggle) {
                    this.toggleDiplomaticRow(diplomaticToggle, tabId);
                }
            });

            // Keyboard activation (Enter/Space) for the same star markers -
            // they're reachable via tabindex so clicking isn't the only way in.
            tabPanel.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const noteMarker = e.target.closest('.syn-note-marker[data-note-text]');
                if (noteMarker) {
                    e.preventDefault();
                    this.showNotePopup(noteMarker.getAttribute('data-note-text'));
                }
            });
        }
        
        // Setup entry creation events
        const newVariantBtn = document.getElementById(`new-variant-btn-${tabId}`);
        const editVariantBtn = document.getElementById(`edit-variant-btn-${tabId}`);
        const cancelVariantBtn = document.getElementById(`cancel-variant-btn-${tabId}`);
        const deleteVariantBtn = document.getElementById(`delete-variant-btn-${tabId}`);
        const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
        const readingAnaSelect = document.getElementById(`reading-ana-select-${tabId}`);

        if (newVariantBtn) {
            newVariantBtn.addEventListener('click', () => this.toggleCreationMode(tabId));
        }

        if (editVariantBtn) {
            editVariantBtn.addEventListener('click', () => this.toggleEditMode(tabId));
        }

        if (cancelVariantBtn) {
            cancelVariantBtn.addEventListener('click', () => this.cancelEntryMode(tabId));
        }

        if (deleteVariantBtn) {
            deleteVariantBtn.addEventListener('click', () => this.deleteCurrentEntryOnServer(tabId));
        }

        if (readingGroupSelect) {
            readingGroupSelect.addEventListener('change', (e) => this.handleReadingGroupChange(tabId, e.target.value));
        }

        const readingMainSelect = document.getElementById(`reading-main-select-${tabId}`);
        if (readingMainSelect) {
            readingMainSelect.addEventListener('change', (e) => {
                this.selectedMainWitness[this.currentReadingGroup] = e.target.value;
            });
        }

        if (readingAnaSelect) {
            readingAnaSelect.addEventListener('change', (e) => this.handleAnaChange(tabId, this.currentReadingGroup, e.target.value));
        }
    }

    loadProjectDataIntoTab(tabId, data) {
        if (!data) return;

        // Load main text
        const mainTextContent = document.getElementById(`main-text-content-${tabId}`);
        if (mainTextContent && data.mainTextData && data.mainTextData.content) {
            mainTextContent.innerHTML = data.mainTextData.content;
        }

        const mainTextHeading = document.getElementById(`main-text-heading-${tabId}`);
        if (mainTextHeading) {
            mainTextHeading.textContent = this.getMainTextHeading();
        }

        // Setup apparatus data for this tab
        const tab = this.tabs.get(tabId);
        if (tab) {
            tab.apparatusData = data.apparatusData;
            tab.synopticMapData = data.synopticMapData;
            tab.mainTextData = data.mainTextData;
            tab.apparatusEntries = data.apparatusEntries;
            tab.currentEntryIndex = 0;
            tab.groupedEntries = this.groupEntriesByCorresp(data.apparatusEntries);
            tab.entryKeys = Object.keys(tab.groupedEntries);

            // Sort entry keys by location
            tab.entryKeys.sort(this.entryKeyComparator(tab));
            
            // Set initial activeSubentryIndex to first non-placeholder entry
            if (tab.entryKeys.length > 0) {
                const firstCorresp = tab.entryKeys[0];
                const firstEntries = tab.groupedEntries[firstCorresp];
                tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(firstEntries);
            } else {
                tab.activeSubentryIndex = -1;
            }

            // Display apparatus entries
            this.updateApparatusDisplay(tabId);
            
            // Mark gap symbols that have apparatus content
            this.markGapSymbolsWithContent(tab);

            // Show navigation if needed
            const navigation = document.getElementById(`apparatus-navigation-${tabId}`);
            if (navigation && tab.entryKeys.length > 1) {
                navigation.style.display = 'flex';
            }
        }
        
        // Set up token click event delegation for edit mode detection
        this.setupTokenEventDelegation();
    }

    markGapSymbolsWithContent(tab) {
        if (!tab || !tab.apparatusEntries) return;
        
        // Get all apparatus entries that are NOT placeholders
        const entriesWithContent = tab.apparatusEntries.filter(entry => !entry.is_placeholder);
        
        // Create a set of container IDs that have apparatus content
        const containerIdsWithContent = new Set();
        entriesWithContent.forEach(entry => {
            if (entry.corresp) {
                // Extract container ID from corresp (remove prefix if present)
                const containerId = entry.corresp.includes(':') ? entry.corresp.split(':')[1] : entry.corresp;
                containerIdsWithContent.add(containerId);
            }
        });
        
        // Find all .tei-gap-synoptic elements in the main text
        const gapElements = document.querySelectorAll('.tei-gap-synoptic[data-container-id]');
        gapElements.forEach(gapElement => {
            const containerId = gapElement.getAttribute('data-container-id');
            if (containerId && containerIdsWithContent.has(containerId)) {
                gapElement.classList.add('has-content');
            } else {
                gapElement.classList.remove('has-content');
            }
        });
    }

    updateHighlighting(textarea, highlightCode) {
        if (!textarea || !highlightCode) return;
        
        const content = textarea.value;
        const fileSize = content.length;
        const SIZE_THRESHOLD = 2000 * 1024; // 2MB threshold for disabling highlighting
        
        // Skip the content change check for now to ensure proper updates
        // if (highlightCode.textContent === content) return;
        
        // Ensure identical whitespace handling including trailing lines
        let processedContent = content;
        
        // Handle empty lines with zero-width spaces
        if (processedContent.includes('\n\n')) {
            processedContent = processedContent.replace(/\n\n/g, '\n\u200B\n');
        }
        
        // Ensure trailing newline consistency
        // If textarea ends with newline, make sure highlight also shows that empty line
        if (processedContent.endsWith('\n')) {
            processedContent += '\u200B'; // Add zero-width space to preserve trailing line
        }
        
        highlightCode.textContent = processedContent;
        
        // Conditionally apply syntax highlighting based on file size
        if (fileSize > SIZE_THRESHOLD) {
            // For large files, skip Prism.js highlighting to improve performance
            // Remove any existing Prism classes to show plain text
            highlightCode.className = '';
            // Ensure the highlight element is visible (not hidden by empty workspace)
            const highlightParent = highlightCode.parentElement;
            if (highlightParent) {
                highlightParent.style.display = 'block';
            }
        } else {
            // For smaller files, apply normal syntax highlighting
            // Ensure the language class is set for XML
            if (!highlightCode.classList.contains('language-xml')) {
                highlightCode.classList.add('language-xml');
            }
            
            // Apply Prism.js highlighting
            if (typeof Prism !== 'undefined') {
                Prism.highlightElement(highlightCode);
            }
            
            // Ensure the highlight element is visible
            const highlightParent = highlightCode.parentElement;
            if (highlightParent) {
                highlightParent.style.display = 'block';
            }
        }
    }

    syncScroll(textarea, highlightCode) {
        if (!textarea || !highlightCode) return;
        const highlight = highlightCode.parentElement;
        if (highlight) {
            // Force immediate scroll sync with bounds checking
            requestAnimationFrame(() => {
                // Constrain scroll position to prevent over-scrolling
                const maxScrollTop = Math.min(
                    textarea.scrollHeight - textarea.clientHeight,
                    highlight.scrollHeight - highlight.clientHeight
                );
                
                const scrollTop = Math.min(textarea.scrollTop, maxScrollTop);
                
                highlight.scrollTop = scrollTop;
                highlight.scrollLeft = textarea.scrollLeft;
            });
        }
    }

    insertTab(textarea, highlightCode) {
        if (!textarea) return;
        
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const value = textarea.value;
        
        textarea.value = value.substring(0, start) + '    ' + value.substring(end);
        textarea.selectionStart = textarea.selectionEnd = start + 4;
        this.updateHighlighting(textarea, highlightCode);
    }

    updateApparatusDisplay(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.entryKeys || tab.entryKeys.length === 0) {
            const content = document.getElementById(`apparatus-content-${tabId}`);
            if (content) {
                content.innerHTML = '<p>No apparatus entries to display</p>';
            }
            this.updateDeleteButtonVisibility(tabId);
            this.updateEditButtonVisibility(tabId);
            return;
        }

        // Get current entry data
        const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
        const currentEntries = tab.groupedEntries[currentCorresp];
        const currentLoc = currentEntries.length > 0 && currentEntries[0].loc ? currentEntries[0].loc : '';

        // Generate HTML for current entry
        // Use max(0, activeSubentryIndex) to handle -1 case (no non-placeholder entries)
        const displayIndex = Math.max(0, tab.activeSubentryIndex || 0);
        const htmlContent = this.generateLocationHTML(currentLoc, currentEntries, displayIndex);
        
        // Set content
        const content = document.getElementById(`apparatus-content-${tabId}`);
        if (content) {
            content.innerHTML = htmlContent;
        }

        // Update navigation controls
        this.updateNavigationControls(tabId);
        
        // Show location details for current entry
        if (currentCorresp) {
            this.showLocationDetailsForTab(tabId, currentCorresp);
        }
        
        // Highlight the corresponding synoptic unit
        if (currentEntries.length > 0) {
            // Extract container ID from the corresp field (remove prefix if present)
            const containerId = currentCorresp.includes(':') ? currentCorresp.split(':')[1] : currentCorresp;
            this.highlightSynopticUnit(containerId);
        }
        
        // Set up drag-and-drop sorting for apparatus entries
        this.setupApparatusSorting(tabId);

        // Set up editable note areas (italics -> <mentioned> on save)
        this.setupNoteEditing(tabId);

        this.updateDeleteButtonVisibility(tabId);
        this.updateEditButtonVisibility(tabId);
    }

    updateDeleteButtonVisibility(tabId) {
        const deleteBtn = document.getElementById(`delete-variant-btn-${tabId}`);
        if (!deleteBtn) return;

        if (this.creationMode || this.editMode) {
            deleteBtn.style.display = 'none';
            return;
        }

        // Transposition entries CAN be deleted (the backend just removes the
        // <app> by index regardless of its structure) - unlike editing, delete
        // doesn't need to reconstruct or validate the entry's content.
        // Explicit-<lem>-override entries stay excluded, same as edit.
        const entry = this.getCurrentActiveEntry(tabId);
        const isDeletable = entry && !entry.is_placeholder && !entry.is_generated && !entry.lemma_is_explicit;

        deleteBtn.style.display = isDeletable ? '' : 'none';
    }

    updateEditButtonVisibility(tabId) {
        const editBtn = document.getElementById(`edit-variant-btn-${tabId}`);
        if (!editBtn) return;

        // While in creation mode the button is already hidden by
        // toggleCreationMode; while in edit mode it's the active "Finish"
        // toggle itself - leave both alone here.
        if (this.creationMode || this.editMode) {
            return;
        }

        // Only show Edit Entry when the location has a real (non-placeholder)
        // entry and it's the one currently selected.
        // For a generated entry (unrecorded emendation) the same button
        // creates the real entry instead, with the lemma preselected.
        const entry = this.getCurrentActiveEntry(tabId);
        editBtn.style.display = entry && !entry.is_placeholder ? '' : 'none';
        editBtn.textContent = entry && entry.is_generated ? 'Create Entry' : 'Edit Entry';
    }

    updateNavigationControls(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        const counter = document.getElementById(`apparatus-counter-${tabId}`);
        const prevBtn = document.querySelector(`button[data-tab="${tabId}"].apparatus-prev`);
        const nextBtn = document.querySelector(`button[data-tab="${tabId}"].apparatus-next`);
        
        if (counter) {
            counter.textContent = `${tab.currentEntryIndex + 1} / ${tab.entryKeys.length}`;
        }
        
        if (prevBtn) {
            prevBtn.disabled = tab.currentEntryIndex === 0;
        }
        if (nextBtn) {
            nextBtn.disabled = tab.currentEntryIndex === tab.entryKeys.length - 1;
        }
    }

    creationHasSelection() {
        return Object.values(this.selectedTokens || {}).some(tokens => tokens && tokens.length > 0)
            || Object.values(this.selectedVerses || {}).some(verses => verses && verses.length > 0);
    }

    hasEntryInProgress() {
        // An entry being edited or created - even with nothing selected yet.
        return this.editMode || this.creationMode;
    }

    confirmDiscardEntry(action) {
        // Ask before leaving an entry in progress. true: go ahead (the caller
        // discards it), false: stay and keep working on it.
        if (!this.hasEntryInProgress()) return true;
        const what = this.editMode ? 'editing an entry' : 'creating a new entry';
        return confirm(`You are ${what}. Do you want to stop and ${action}? Unsaved changes will be lost.\n\n`
            + `OK: discard the changes and ${action}.\nCancel: keep working on the entry.`);
    }

    confirmLeaveEditMode(tabId, action = 'go to the other location') {
        // Moving to another location while an entry is being edited or
        // created would leave its selection behind. Ask first; on yes,
        // discard it (like Cancel) so the move can go ahead.
        if (!this.hasEntryInProgress()) return true;
        if (!this.confirmDiscardEntry(action)) return false;
        this.cancelEntryMode(tabId);
        return true;
    }

    showPreviousEntry(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        if (tab.currentEntryIndex > 0) {
            if (!this.confirmLeaveEditMode(tabId)) return;
            tab.currentEntryIndex--;
            
            // Set to first non-placeholder entry, or -1 if all are placeholders
            const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
            const currentEntries = tab.groupedEntries[currentCorresp];
            tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(currentEntries);
            
            this.updateApparatusDisplay(tabId);
        }
    }

    showNextEntry(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        if (tab.currentEntryIndex < tab.entryKeys.length - 1) {
            if (!this.confirmLeaveEditMode(tabId)) return;
            tab.currentEntryIndex++;
            
            // Set to first non-placeholder entry, or -1 if all are placeholders
            const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
            const currentEntries = tab.groupedEntries[currentCorresp];
            tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(currentEntries);
            
            this.updateApparatusDisplay(tabId);
        }
    }

    goToLocNumber(tabId) {
        const input = document.querySelector(`input[data-tab="${tabId}"].apparatus-goto-input`);
        const tab = this.tabs.get(tabId);
        
        if (!input || !tab) return;
        
        const locNumber = input.value.trim();
        if (!locNumber) return;

        // Find the entry with matching loc number
        const targetIndex = tab.entryKeys.findIndex(corresp => {
            const entries = tab.groupedEntries[corresp];
            if (entries && entries.length > 0) {
                const loc = entries[0].loc;
                return loc === locNumber || loc === String(locNumber);
            }
            return false;
        });

        if (targetIndex !== -1) {
            if (targetIndex !== tab.currentEntryIndex && !this.confirmLeaveEditMode(tabId)) return;
            tab.currentEntryIndex = targetIndex;
            
            // Set to first non-placeholder entry, or -1 if all are placeholders
            const currentCorresp = tab.entryKeys[targetIndex];
            const currentEntries = tab.groupedEntries[currentCorresp];
            tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(currentEntries);
            
            this.updateApparatusDisplay(tabId);
            input.value = '';
        } else {
            // Show feedback for invalid loc number
            input.style.border = '2px solid red';
            setTimeout(() => {
                input.style.border = '';
            }, 1000);
        }
    }

    findFirstNonPlaceholderEntry(entries) {
        if (!entries || entries.length === 0) return -1;
        
        for (let i = 0; i < entries.length; i++) {
            if (!entries[i].is_placeholder) {
                return i;
            }
        }
        return -1; // All entries are placeholders
    }

    setActiveSubentry(tabId, corresp, subentryIndex) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        if (this.hasEntryInProgress() && subentryIndex !== tab.activeSubentryIndex) {
            if (!this.confirmDiscardEntry('select the other entry')) return;
            // Leaving the mode re-renders the location (list, details and
            // highlighting) for tab.activeSubentryIndex - so set it first.
            tab.activeSubentryIndex = subentryIndex;
            this.cancelEntryMode(tabId);
            return;
        }

        // Update active subentry index for current corresp
        tab.activeSubentryIndex = subentryIndex;

        // Remove active class from all subentries in this tab
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (tabPanel) {
            tabPanel.querySelectorAll('.classical-subentry.active').forEach(entry => {
                entry.classList.remove('active');
            });

            // Add active class to the selected subentry
            const activeSubentry = tabPanel.querySelector(
                `.classical-subentry[data-corresp="${corresp}"][data-subentry-index="${subentryIndex}"]`
            );
            if (activeSubentry) {
                activeSubentry.classList.add('active');

                // Highlight corresponding tokens
                this.highlightTokensForEntry(tabId, corresp, subentryIndex);
            }
        }

        // The buttons follow the selected entry: "Create Entry" for a
        // not-saved one, "Edit Entry" for a saved one, none for a placeholder.
        this.updateDeleteButtonVisibility(tabId);
        this.updateEditButtonVisibility(tabId);
    }

    highlightTokensForEntry(tabId, corresp, subentryIndex) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        // Clear any existing token highlights
        this.clearTokenHighlights(tabId);

        // First, add gray background to all tokens that have apparatus entries
        this.addApparatusBackgroundToTokens(tabId, corresp);

        // Get the entry data
        const entries = tab.groupedEntries[corresp];
        if (!entries || subentryIndex >= entries.length) return;

        const entry = entries[subentryIndex];
        if (entry.is_placeholder) return;

        // Highlight lemma tokens in green
        if (entry.lemma && entry.lemma.attributes && entry.lemma.attributes.corresp) {
            this.highlightTokensFromCorresp(entry.lemma.attributes.corresp, 'lemma');
        }

        // Highlight reading tokens with different colors for each reading group
        if (entry.readings && entry.readings.length > 0) {
            entry.readings.forEach((reading, index) => {
                if (reading.attributes && reading.attributes.corresp) {
                    // Use different reading classes for each reading group
                    const readingType = `reading-${index + 1}`;
                    this.highlightTokensFromCorresp(reading.attributes.corresp, readingType);
                }
            });
        }
    }

    addApparatusBackgroundToTokens(tabId, corresp) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        // Get all entries for this location
        const entries = tab.groupedEntries[corresp];
        if (!entries) return;

        // Collect all corresp values from all entries at this location
        const allCorrespValues = [];
        entries.forEach(entry => {
            if (entry.is_placeholder) return;
            
            // Add lemma corresp
            if (entry.lemma && entry.lemma.attributes && entry.lemma.attributes.corresp) {
                allCorrespValues.push(entry.lemma.attributes.corresp);
            }
            
            // Add reading corresp values
            if (entry.readings && entry.readings.length > 0) {
                entry.readings.forEach(reading => {
                    if (reading.attributes && reading.attributes.corresp) {
                        allCorrespValues.push(reading.attributes.corresp);
                    }
                });
            }
        });

        // Apply has-apparatus class to all these tokens
        allCorrespValues.forEach(correspValue => {
            this.addHasApparatusClassFromCorresp(correspValue);
        });
    }

    addHasApparatusClassFromCorresp(correspValue) {
        // Parse corresp attribute like "a:range(w_12_1, w_12_2)" or "ba:w_12_1 bb:w_12_1"
        const correspParts = this.splitCorrespParts(correspValue);

        correspParts.forEach(part => {
            if (part.includes(':')) {
                const colonIndex = part.indexOf(':');
                const prefix = part.substring(0, colonIndex);
                const tokenSpec = part.substring(colonIndex + 1);

                this.addHasApparatusClassForPrefix(prefix, tokenSpec);
            }
        });
    }

    splitCorrespParts(correspValue) {
        // Split a corresp/target value like "a:range(w_12_1, w_12_2)" or
        // "ba:w_12_1 bb:w_12_1" into its "prefix:spec" parts. A naive
        // split(' ') would break a single range() ref in two, since its own
        // "start, end" separator is also a space - so track whether we're
        // inside an unclosed range(...) and keep joining until it closes.
        const correspParts = [];
        let currentPart = '';
        let inRange = false;

        const tokens = correspValue.split(/\s+/);
        for (const token of tokens) {
            if (token.includes('range(')) {
                inRange = true;
                currentPart = token;
            } else if (inRange && token.endsWith(')')) {
                currentPart += ' ' + token;
                correspParts.push(currentPart);
                currentPart = '';
                inRange = false;
            } else if (inRange) {
                currentPart += ' ' + token;
            } else {
                correspParts.push(token);
            }
        }

        // Handle case where we're still in a range at the end
        if (currentPart) {
            correspParts.push(currentPart);
        }

        return correspParts;
    }

    parseTokenSpec(tokenSpec) {
        if (tokenSpec.startsWith('left(') && tokenSpec.endsWith(')'))
            return { type: 'left', id: tokenSpec.slice(5, -1) };
        if (tokenSpec.startsWith('right(') && tokenSpec.endsWith(')'))
            return { type: 'right', id: tokenSpec.slice(6, -1) };
        if (tokenSpec.startsWith('range(') && tokenSpec.endsWith(')')) {
            const [start, end] = tokenSpec.slice(6, -1).split(',').map(s => s.trim());
            return { type: 'range', start, end };
        }
        return { type: 'single', id: tokenSpec };
    }

    addHasApparatusClassForPrefix(prefix, tokenSpec) {
        const witElement = document.querySelector(`.syn-line-wit[data-line-id^="${prefix}:"]`);
        if (!witElement) return;
        const synLine = witElement.closest('.syn-line');
        if (!synLine) return;
        const synLineContent = synLine.querySelector('.syn-line-content');
        if (!synLineContent) return;

        const spec = this.parseTokenSpec(tokenSpec);
        if (spec.type === 'range') {
            this.addHasApparatusClassToTokenRange(synLineContent, spec.start, spec.end);
        } else if (spec.type === 'left') {
            const token = synLineContent.querySelector(`.syn-token-pre[data-token-id="${spec.id}"]`);
            if (token) token.classList.add('has-apparatus');
        } else if (spec.type === 'right') {
            const token = synLineContent.querySelector(`.syn-token-post[data-token-id="${spec.id}"]`);
            if (token) token.classList.add('has-apparatus');
        } else {
            this.addHasApparatusClassToSingleToken(synLineContent, spec.id);
        }
    }

    addHasApparatusClassToSingleToken(container, tokenId) {
        const token = container.querySelector(`.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id="${tokenId}"]`);
        if (token) {
            token.classList.add('has-apparatus');
        }
    }

    addHasApparatusClassToTokenRange(container, startTokenId, endTokenId) {
        const allTokens = container.querySelectorAll('.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id]');

        let inRange = false;
        let foundStart = false;

        for (const token of allTokens) {
            const tokenId = token.getAttribute('data-token-id');

            if (tokenId === startTokenId) {
                inRange = true;
                foundStart = true;
            }

            if (inRange) {
                token.classList.add('has-apparatus');
            }

            if (tokenId === endTokenId && foundStart) {
                break;
            }
        }
    }

    clearTokenHighlights(tabId) {
        // Remove navigation highlighting classes but keep .has-apparatus class
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (tabPanel) {
            // Remove lemma highlighting
            tabPanel.querySelectorAll('.syn-token.highlight-lemma').forEach(token => {
                token.classList.remove('highlight-lemma');
            });
            
            // Remove all reading highlighting classes (reading-1, reading-2, etc.)
            tabPanel.querySelectorAll('.syn-token[class*="highlight-reading"]').forEach(token => {
                // Remove all classes that start with 'highlight-reading'
                const classesToRemove = Array.from(token.classList).filter(cls => cls.startsWith('highlight-reading'));
                token.classList.remove(...classesToRemove);
            });
            
            // Keep .has-apparatus class - it provides useful visual context during editing
            this.clearVerseClasses(tabPanel, 'verse-highlight');
        }
    }

    highlightTokensFromCorresp(correspValue, type) {
        // Parse corresp attribute like "a:range(w_12_1, w_12_2)" or "ba:w_12_1 bb:w_12_1"
        const correspParts = this.splitCorrespParts(correspValue);

        correspParts.forEach(part => {
            // A whole-verse part (a row's own synoptic token) frames the row.
            const verseRows = this.rowsForLineToken(part);
            if (verseRows.length > 0) {
                verseRows.forEach(row => row.classList.add('verse-highlight', `verse-highlight-${type}`));
                return;
            }
            if (part.includes(':')) {
                const colonIndex = part.indexOf(':');
                const prefix = part.substring(0, colonIndex);
                const tokenSpec = part.substring(colonIndex + 1);
                
                this.highlightTokensForPrefix(prefix, tokenSpec, type);
            }
        });
    }

    highlightTokensForPrefix(prefix, tokenSpec, type) {
        const witElement = document.querySelector(`.syn-line-wit[data-line-id^="${prefix}:"]`);
        if (!witElement) return;
        const synLine = witElement.closest('.syn-line');
        if (!synLine) return;
        const synLineContent = synLine.querySelector('.syn-line-content');
        if (!synLineContent) return;

        const spec = this.parseTokenSpec(tokenSpec);
        if (spec.type === 'range') {
            this.highlightTokenRange(synLineContent, spec.start, spec.end, type);
        } else if (spec.type === 'left') {
            const token = synLineContent.querySelector(`.syn-token-pre[data-token-id="${spec.id}"]`);
            if (token) token.classList.add(`highlight-${type}`);
        } else if (spec.type === 'right') {
            const token = synLineContent.querySelector(`.syn-token-post[data-token-id="${spec.id}"]`);
            if (token) token.classList.add(`highlight-${type}`);
        } else {
            this.highlightSingleToken(synLineContent, spec.id, type);
        }
    }

    highlightSingleToken(container, tokenId, type) {
        const token = container.querySelector(`.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id="${tokenId}"]`);
        if (token) {
            token.classList.add(`highlight-${type}`);
        }
    }

    highlightTokenRange(container, startTokenId, endTokenId, type) {
        const allTokens = container.querySelectorAll('.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id]');

        let inRange = false;
        let foundStart = false;

        for (const token of allTokens) {
            const tokenId = token.getAttribute('data-token-id');

            if (tokenId === startTokenId) {
                inRange = true;
                foundStart = true;
            }

            if (inRange) {
                token.classList.add(`highlight-${type}`);
            }

            if (tokenId === endTokenId && foundStart) {
                break;
            }
        }
    }

    bindEvents() {
        // Navbar dropdown menu events
        document.getElementById('openFile').addEventListener('click', () => this.openFile());
        document.getElementById('openProjectDirectory').addEventListener('click', () => this.openProjectDirectory());
        document.getElementById('switchApparatusFile').addEventListener('click', () => this.switchApparatusFile());
        document.getElementById('saveFile').addEventListener('click', () => this.saveFile());
        document.getElementById('saveAsFile').addEventListener('click', () => this.saveAsFile());

        // Toolbar icon events
        document.getElementById('openProjectDirectoryIcon').addEventListener('click', () => this.openProjectDirectory());
        document.getElementById('switchApparatusFileIcon').addEventListener('click', () => this.switchApparatusFile());
        document.getElementById('editSynopticMapIcon').addEventListener('click', () => this.openSynopticEditor());
        document.getElementById('reloadTextsIcon').addEventListener('click', () => this.reloadTexts());
        document.getElementById('openHelpIcon').addEventListener('click', () => this.openHelp());
        document.getElementById('openHelp').addEventListener('click', () => this.openHelp());
        document.getElementById('apparatusIntroduction').addEventListener('click', () => this.openIntroductionDialog());
        document.getElementById('verseTranspositions').addEventListener('click', () => this.openVerseTranspositionsDialog());

        // Global "n" shortcut for New Entry (mirrors clicking the button,
        // including its "Finish" toggle once in creation mode). Ignored
        // while typing anywhere (a note, the main text editor, the goto-loc
        // box, ...), while editing an existing entry (the button itself is
        // hidden then), or when no project is open.
        document.addEventListener('keydown', (event) => {
            if (event.key.toLowerCase() !== 'n' || event.ctrlKey || event.metaKey || event.altKey) return;

            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
                return;
            }

            const tab = this.tabs.get(this.activeTabId);
            if (!tab || tab.type !== 'project' || this.editMode) return;

            event.preventDefault();
            this.toggleCreationMode(this.activeTabId);
        });

        // Add click handler for any element with data-container-id attribute
        document.addEventListener('click', (e) => {
            const target = e.target.closest('[data-container-id]');
            if (target) {
                const containerId = target.getAttribute('data-container-id');
                if (containerId) {
                    this.goToCorrespEntry(containerId);
                }
            }
        });
    }


    async apiRequest(endpoint, options = {}) {
        try {
            const response = await fetch(`${API_BASE}${endpoint}`, {
                headers: {
                    'Content-Type': 'application/json',
                    ...options.headers
                },
                ...options
            });

            if (!response.ok) {
                // The backend returns a JSON {error: "..."} body even on
                // non-2xx responses (e.g. 404 "Apparatus file not found: X")
                // - surface that instead of a bare, unhelpful HTTP status,
                // falling back to the status line if the body isn't JSON.
                let detail = response.statusText;
                try {
                    const errorBody = await response.json();
                    if (errorBody && errorBody.error) {
                        detail = errorBody.error;
                    }
                } catch (parseError) {
                    // Body wasn't JSON (or was empty) - keep the status text.
                }
                throw new Error(`HTTP ${response.status}: ${detail}`);
            }

            return await response.json();
        } catch (error) {
            this.updateStatus(`Error: ${error.message}`, 'error');
            throw error;
        }
    }

    async loadFile(filepath) {
        try {
            this.updateStatus('Loading file...');
            const data = await this.apiRequest(`/file/${encodeURIComponent(filepath)}`);
            
            // File content will be displayed in the tab
            
            this.textarea.value = data.content;
            // File content highlighting now handled in tab-specific editor
            // File name is now displayed in the tab title
            this.currentFile = filepath;
            
            this.updateStatus(`Loaded: ${data.filename}`);
        } catch (error) {
            this.updateStatus(`Failed to load file: ${error.message}`, 'error');
        }
    }

    async saveFile() {
        if (!this.currentFile) {
            this.updateStatus('No file selected', 'error');
            return;
        }

        try {
            this.updateStatus('Saving file...');
            const content = this.textarea.value;
            
            await this.apiRequest('/save', {
                method: 'POST',
                body: JSON.stringify({
                    filename: this.currentFile,
                    content: content
                })
            });
            
            this.updateStatus('File saved successfully');
        } catch (error) {
            this.updateStatus(`Failed to save file: ${error.message}`, 'error');
        }
    }

    openFile() {
        if (window.electronAPI?.isElectron) {
            // Native dialog - browser input.click() doesn't work when triggered
            // via a menu action (see electron/main.js's dialog:open-file).
            this.showFileLoadingPopup();
            this.updateStatus('Opening file...');
            window.electronAPI.openFileDialog()
                .then(result => {
                    this.hideFileLoadingPopup();
                    if (!result) return; // user cancelled
                    this.createTab('file', result.name, result.content, {
                        filename: result.name,
                        filepath: result.name
                    });
                    this.updateStatus(`Opened: ${result.name}`);
                })
                .catch(() => {
                    this.hideFileLoadingPopup();
                    this.updateStatus('Failed to open file', 'error');
                });
            return;
        }

        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xml,.tei,.txt';
        input.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                // Show loading popup
                this.showFileLoadingPopup();
                this.updateStatus('Opening file...');
                
                const reader = new FileReader();
                reader.onload = (e) => {
                    // Hide loading popup
                    this.hideFileLoadingPopup();
                    
                    // Create a new tab for the file
                    this.createTab('file', file.name, e.target.result, {
                        filename: file.name,
                        filepath: file.name
                    });
                    
                    this.updateStatus(`Opened: ${file.name}`);
                };
                
                reader.onerror = () => {
                    // Hide loading popup on error
                    this.hideFileLoadingPopup();
                    this.updateStatus('Failed to open file', 'error');
                };
                
                reader.readAsText(file);
            }
        });
        input.click();
    }

    openProjectDirectory() {
        if (window.electronAPI?.isElectron) {
            // Native dialog - browser input.click() doesn't work when triggered
            // via a menu action (see electron/main.js's dialog:open-project-directory).
            window.electronAPI.openDirectoryDialog().then(result => {
                if (result && result.files.length > 0) {
                    this.processProjectDirectory(result.files, result.directoryPath);
                }
            });
            return;
        }

        const input = document.createElement('input');
        input.type = 'file';
        input.webkitdirectory = true; // Allow directory selection
        input.multiple = true;

        // Clear the input value to ensure change event fires even for same directory
        input.value = '';

        input.addEventListener('change', (e) => {
            const files = Array.from(e.target.files);
            if (files.length > 0) {
                this.processProjectDirectory(files);
            }
        });
        input.click();
    }

    async processProjectDirectory(files, absoluteDirectoryPath = null) {
        try {
            // Fresh independent loading sequence - start from scratch, reading from disk.
            this.activeLoadingSteps = null;
            this.completedLoadingSteps = new Set();
            this.showLoadingPopup();
            this.updateLoadingStep('step-reading', 'active');
            this.updateStatus('Processing project directory...');

            await this.readFilesIntoProjectFiles(files, absoluteDirectoryPath);

            this.updateLoadingStep('step-reading', 'completed');
            this.updateStatus(`Loaded ${this.projectFiles.size} files from relevant folders (apparatus, synopses, texts, indexes)`);

            // Auto-detect and process apparatus and synoptic map files
            await this.autoProcessProjectFiles();

        } catch (error) {
            this.showErrorPopup('Project Directory Error', `Failed to process project directory: ${error.message}`);
        }
    }

    async readFilesIntoProjectFiles(files, absoluteDirectoryPath = null) {
        // Store all files in the project
        this.projectFiles.clear();

        // files is either real browser File objects (webkitdirectory picker,
        // web deployment) with .webkitRelativePath, or - in Electron -
        // {relativePath, content} objects pre-read by main.js's native
        // directory dialog (see openProjectDirectory).
        const pathOf = (file) => file.webkitRelativePath || file.relativePath || file.name;

        // Extract and store project directory path. In Electron,
        // absoluteDirectoryPath (from the native dialog) is used instead of
        // just the directory's bare name, so the backend can resolve
        // save/write requests against the real filesystem location - its cwd
        // is always inside the app bundle, not wherever the project actually
        // lives (see resolve_apparatus_file_on_disk in backend/routes.py).
        if (absoluteDirectoryPath) {
            this.currentProjectDirectory = absoluteDirectoryPath;
        } else if (files.length > 0) {
            const firstFilePath = pathOf(files[0]);
            // Extract the root directory name (first part of the path)
            this.currentProjectDirectory = firstFilePath.split('/')[0];
        }

        // Filter files to only process relevant folders: apparatus, synopses,
        // texts, indexes (the last holds the shared witness-index file some
        // projects use to declare editorial sigla - see electron/main.js's
        // matching RELEVANT_PROJECT_FOLDERS).
        const relevantFolders = ['apparatus', 'synopses', 'texts', 'indexes'];
        const filteredFiles = files.filter(file => {
            const pathParts = pathOf(file).split('/');

            // Skip files in root directory or irrelevant folders
            if (pathParts.length < 2) return false;

            // Check if the first folder (after project root) is in our relevant folders
            const folderName = pathParts[1];
            return relevantFolders.includes(folderName);
        });

        // Read filtered files and store them
        const fileReadPromises = filteredFiles.map(file => {
            const relativePath = pathOf(file);

            if (typeof file.content === 'string') {
                // Already read by Electron's native dialog handler
                this.projectFiles.set(relativePath, {
                    content: file.content,
                    file: file,
                    path: relativePath
                });
                return Promise.resolve();
            }

            return new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = (e) => {
                    this.projectFiles.set(relativePath, {
                        content: e.target.result,
                        file: file,
                        path: relativePath
                    });
                    resolve();
                };
                reader.readAsText(file);
            });
        });

        // Wait for all files to be read
        await Promise.all(fileReadPromises);
    }

    async switchApparatusFile() {
        if (!this.currentProjectDirectory || this.projectFiles.size === 0) {
            alert('No project is open yet. Use "Open Project Directory" first.');
            return;
        }

        if (this.creationMode || this.editMode) {
            if (!confirm('You have an entry in progress. Switching apparatus files will discard it. Continue?')) {
                return;
            }
            // Reuse the same cleanup Cancel already does, minus any save call.
            this.cancelEntryMode(this.activeTabId);
        }

        const apparatusFiles = Array.from(this.projectFiles.entries())
            .filter(([path]) => path.includes('/apparatus/') && path.endsWith('.xml'))
            .map(([path, fileData]) => ({ path, ...fileData }));

        if (apparatusFiles.length === 0) {
            alert('No apparatus files found in this project.');
            return;
        }

        const chosen = await new Promise(resolve => {
            this.showFilePickerPopup({
                title: 'Switch Apparatus File',
                description: 'Choose a different apparatus file from this project.',
                candidates: apparatusFiles.map(f => ({
                    path: f.path,
                    label: this.extractApparatusTitle(f.content) || f.path.split('/').pop(),
                    sublabel: f.path,
                    content: f.content
                })),
                onSelect: (candidate) => resolve(candidate),
                onCancel: () => resolve(null)
            });
        });

        if (!chosen) return;

        // Fresh independent loading sequence, reusing project files already
        // cached in memory - skip the "Reading project files" step since
        // nothing gets re-read from disk here.
        this.activeLoadingSteps = null;
        this.completedLoadingSteps = new Set();
        this.showLoadingPopup(HeiCritApp.DEFAULT_LOADING_STEPS.filter(s => s.id !== 'step-reading'));
        await this.processApparatusFileFromProject(chosen.content, chosen.path);
        this.hideLoadingPopup();
    }

    async rereadProjectFilesInPlace() {
        // Re-reads each already-cached project File object's current bytes,
        // without reprompting the OS folder picker. Browsers snapshot File
        // objects to varying degrees - this reflects on-disk edits in
        // Chromium-based browsers (including the Electron shell) in
        // practice, but isn't guaranteed by spec everywhere. A rejected
        // read (e.g. NotReadableError if a file was moved/deleted) is left
        // to propagate to the caller.
        if (window.electronAPI?.isElectron) {
            // Electron's project files are {relativePath, content} objects
            // pre-read by main.js, not File objects, so the main process
            // re-reads the directory instead (also picking up added/removed
            // files).
            const result = await window.electronAPI.rereadProjectDirectory(this.currentProjectDirectory);
            await this.readFilesIntoProjectFiles(result.files, result.directoryPath);
            return;
        }
        const entries = Array.from(this.projectFiles.entries());
        await Promise.all(entries.map(async ([path, fileData]) => {
            const content = await fileData.file.text();
            this.projectFiles.set(path, { ...fileData, content });
        }));
    }

    async reloadTexts() {
        if (!this.currentProjectDirectory || this.projectFiles.size === 0) {
            alert('No project is open yet. Use "Open Project Directory" first.');
            return;
        }
        if (!this.currentApparatusFile) {
            alert('No apparatus file is currently loaded.');
            return;
        }

        if (this.creationMode || this.editMode) {
            if (!confirm('You have an entry in progress. Reloading texts will discard it. Continue?')) {
                return;
            }
            // Reuse the same cleanup Cancel already does, minus any save call.
            this.cancelEntryMode(this.activeTabId);
        }

        try {
            this.activeLoadingSteps = null;
            this.completedLoadingSteps = new Set();
            this.showLoadingPopup();
            this.updateLoadingStep('step-reading', 'active');
            this.updateStatus('Re-reading witness texts from disk...');

            await this.rereadProjectFilesInPlace();

            this.updateLoadingStep('step-reading', 'completed');

            const apparatusFileData = this.projectFiles.get(this.currentApparatusFile);
            if (!apparatusFileData) {
                throw new Error(`Apparatus file (${this.currentApparatusFile}) is no longer available`);
            }

            await this.processApparatusFileFromProject(apparatusFileData.content, this.currentApparatusFile, true);

            this.hideLoadingPopup();
            this.updateStatus('Texts reloaded from disk.');
        } catch (error) {
            this.hideLoadingPopup();
            this.showErrorPopup(
                'Reload Failed',
                `Could not re-read project files from disk (${error.message}). This can happen if the ` +
                `browser no longer has access to the original files. Use "Open Project Directory" to ` +
                `reselect the project folder and try again.`
            );
        }
    }

    async autoProcessProjectFiles() {
        // Look for apparatus files in apparatus/ directory
        const apparatusFiles = Array.from(this.projectFiles.entries())
            .filter(([path]) => path.includes('/apparatus/') && path.endsWith('.xml'))
            .map(([path, fileData]) => ({ path, ...fileData }));

        // Look for synoptic map files in synopses/ directory
        const synopticFiles = Array.from(this.projectFiles.entries())
            .filter(([path]) => path.includes('/synopses/') && path.endsWith('.xml'))
            .map(([path, fileData]) => ({ path, ...fileData }));

        // Stash discovered synoptic candidates so the synoptic-load fallback
        // step (processApparatusInSteps) can offer them if the apparatus's
        // declared synoptic map (corresp) fails to resolve.
        this.candidateSynopticFiles = synopticFiles;

        if (apparatusFiles.length === 0 && synopticFiles.length === 0) {
            this.updateStatus('No apparatus or synoptic map files found in project directory');
            this.showErrorPopup('No Files Found', 'No apparatus files found in apparatus/ directory or synoptic map files found in synopses/ directory.');
            return;
        }

        // Process apparatus file if found
        if (apparatusFiles.length === 1) {
            await this.processApparatusFileFromProject(apparatusFiles[0].content, apparatusFiles[0].path);
        } else if (apparatusFiles.length > 1) {
            // Hide the loading overlay while the user makes a choice
            this.hideLoadingPopup();

            const chosen = await new Promise(resolve => {
                this.showFilePickerPopup({
                    title: 'Multiple Apparatus Files Found',
                    description: 'This project contains more than one apparatus file. Choose which one to open.',
                    candidates: apparatusFiles.map(f => ({
                        path: f.path,
                        label: this.extractApparatusTitle(f.content) || f.path.split('/').pop(),
                        sublabel: f.path,
                        content: f.content
                    })),
                    onSelect: (candidate) => resolve(candidate),
                    onCancel: () => resolve(null)
                });
            });

            if (!chosen) {
                this.projectFiles.clear();
                this.currentProjectDirectory = null;
                this.updateStatus('Project open cancelled');
                return;
            }

            this.showLoadingPopup();
            await this.processApparatusFileFromProject(chosen.content, chosen.path);
        }

        // Small delay to show the final step
        setTimeout(() => {
            this.updateLoadingStep('step-display', 'completed');
            this.hideLoadingPopup();
        }, 500);
    }


    async processApparatusFileFromProject(content, filepath, isReload = false) {
        try {
            this.updateStatus('Processing apparatus file from project...');

            // Store the apparatus file path for save functionality
            this.currentApparatusFile = filepath;

            // Basic client-side XML validation first
            if (!this.validateXML(content)) {
                return; // Error popup will be shown by validateXML
            }

            // Send file to backend with project context for relative path resolution
            await this.sendApparatusToBackendWithProject(content, filepath, isReload);

        } catch (error) {
            this.showErrorPopup('Apparatus File Error', `Failed to process apparatus file: ${error.message}`);
        }
    }

    async sendApparatusToBackendWithProject(content, filepath, isReload = false) {
        try {
            // First validate the file with backend
            this.updateStatus('Validating apparatus file structure...');

            const validationResponse = await this.apiRequest('/apparatus/validate', {
                method: 'POST',
                body: JSON.stringify({
                    content: content,
                    filename: filepath
                })
            });

            if (!validationResponse.valid) {
                const messages = validationResponse.messages.join('\n');
                this.showErrorPopup('Invalid Apparatus File', messages);
                return;
            }

            // Process in steps with real backend calls
            await this.processApparatusInSteps(content, filepath, isReload);

        } catch (error) {
            this.showErrorPopup('Backend Error', `Failed to communicate with backend: ${error.message}`);
        }
    }

    // Loads the synoptic map for the current apparatus, following the
    // apparatus's declared corresp first. If that can't be resolved, falls
    // back to the project's discovered synoptic candidates: auto-selects
    // when there's exactly one, prompts the user when there are several,
    // and otherwise proceeds with an empty synoptic map (visible via status).
    async resolveSynopticMap(filepath, leithsPrefix) {
        // project_files isn't included here - /apparatus/parse already sent
        // and cached the full set server-side (project_files_cache), and it
        // doesn't change within a single project-open sequence, so re-sending
        // the same (potentially very large) payload again would be wasted
        // network/JSON work.
        const synopticResponse = await this.apiRequest('/synoptic/load', {
            method: 'POST',
            body: JSON.stringify({
                apparatus_filepath: filepath,
                leiths_prefix: leithsPrefix
            })
        });

        if (!synopticResponse.success || synopticResponse.synoptic_loaded) {
            return synopticResponse;
        }

        // The declared/chosen synoptic map file was found but its content is
        // invalid (e.g. a <link> missing a base-text target) - this is a data
        // error to fix in the file, not an ambiguous-resolution case, so don't
        // fall back to letting the user pick a different file.
        if (synopticResponse.synoptic_error) {
            return synopticResponse;
        }

        const candidates = this.candidateSynopticFiles || [];

        if (candidates.length === 0) {
            this.updateStatus('Warning: No synoptic map file found or resolved — proceeding without synoptic data.');
            return synopticResponse;
        }

        let chosenPath = null;
        if (candidates.length === 1) {
            chosenPath = candidates[0].path;
        } else {
            this.hideLoadingPopup();
            const chosen = await new Promise(resolve => {
                this.showFilePickerPopup({
                    title: 'Choose Synoptic Map File',
                    description: 'The apparatus file does not declare a synoptic map that could be resolved. Choose which synoptic map to use.',
                    candidates: candidates.map(f => ({
                        path: f.path,
                        label: this.extractApparatusTitle(f.content) || f.path.split('/').pop(),
                        sublabel: f.path
                    })),
                    onSelect: (candidate) => resolve(candidate),
                    onCancel: () => resolve(null)
                });
            });
            this.showLoadingPopup();
            this.updateLoadingStep('step-witnesses', 'completed');
            this.updateLoadingStep('step-synoptic', 'active');
            if (!chosen) {
                this.updateStatus('Warning: No synoptic map selected — proceeding without synoptic data.');
                return synopticResponse;
            }
            chosenPath = chosen.path;
        }

        const retryResponse = await this.apiRequest('/synoptic/load', {
            method: 'POST',
            body: JSON.stringify({
                apparatus_filepath: filepath,
                leiths_prefix: leithsPrefix,
                synoptic_filepath: chosenPath
            })
        });

        if (retryResponse.success && !retryResponse.synoptic_loaded) {
            this.updateStatus('Warning: Could not load the selected synoptic map file — proceeding without synoptic data.');
        }

        return retryResponse;
    }

    async processApparatusInSteps(content, filepath, isReload = false) {
        try {
            const projectFiles = this.getProjectFileList();
            let combinedResponse = {};
            
            // Step 1: Parse apparatus file
            this.updateLoadingStep('step-apparatus', 'active');
            this.updateStatus('Parsing apparatus file...');
            
            const apparatusResponse = await this.apiRequest('/apparatus/parse', {
                method: 'POST',
                body: JSON.stringify({
                    apparatus_content: content,
                    apparatus_filepath: filepath,
                    project_files: projectFiles
                })
            });
            
            if (!apparatusResponse.success) {
                this.showErrorPopup('Processing Error', apparatusResponse.error || 'Failed to parse apparatus');
                return;
            }
            
            combinedResponse = { ...combinedResponse, ...apparatusResponse };
            
            // Step 2: Load witness mappings
            this.updateLoadingStep('step-apparatus', 'completed');
            this.updateLoadingStep('step-witnesses', 'active');
            this.updateStatus('Loading witness mappings...');
            
            const witnessResponse = await this.apiRequest('/witnesses/load', {
                method: 'POST',
                body: JSON.stringify({})
            });
            
            if (!witnessResponse.success) {
                this.showErrorPopup('Processing Error', witnessResponse.error || 'Failed to load witnesses');
                return;
            }
            
            combinedResponse = { ...combinedResponse, ...witnessResponse };
            
            // Step 3: Process synoptic map
            this.updateLoadingStep('step-witnesses', 'completed');
            this.updateLoadingStep('step-synoptic', 'active');
            this.updateStatus('Processing synoptic map...');
            
            const synopticResponse = await this.resolveSynopticMap(filepath, witnessResponse.leiths_prefix);

            if (synopticResponse.synoptic_error) {
                // Make the invalid file available to the synoptic map editor
                // (toolbar icon) so the user can open it, fix the flagged
                // links, save, and reload - without loading the base text or
                // witnesses off of the currently-broken map.
                if (synopticResponse.synoptic_file) {
                    this.synopticMapFile = synopticResponse.synoptic_file;
                }
                this.showSynopticMapErrorPopup(synopticResponse.synoptic_error);
                return;
            }

            if (!synopticResponse.success) {
                this.showErrorPopup('Processing Error', synopticResponse.error || 'Failed to process synoptic map');
                return;
            }
            
            combinedResponse = { ...combinedResponse, ...synopticResponse };
            
            // Step 4: Generate main text
            this.updateLoadingStep('step-synoptic', 'completed');
            this.updateLoadingStep('step-maintext', 'active');
            this.updateStatus('Generating main text...');
            
            // project_files isn't included here either, for the same reason as
            // the synoptic/load calls above - it's already cached server-side.
            const maintextResponse = await this.apiRequest('/maintext/generate', {
                method: 'POST',
                body: JSON.stringify({
                    leiths_path: witnessResponse.leiths_path,
                    apparatus_filepath: filepath
                })
            });
            
            if (!maintextResponse.success) {
                this.showErrorPopup('Processing Error', maintextResponse.error || 'Failed to generate main text');
                return;
            }
            
            combinedResponse = { ...combinedResponse, ...maintextResponse };
            
            // Step 5: Finalize project
            this.updateLoadingStep('step-maintext', 'completed');
            this.updateLoadingStep('step-display', 'active');
            this.updateStatus('Building interface...');
            
            const finalResponse = await this.apiRequest('/project/finalize', {
                method: 'POST',
                body: JSON.stringify({})
            });
            
            if (!finalResponse.success) {
                this.showErrorPopup('Processing Error', finalResponse.error || 'Failed to finalize project');
                return;
            }
            
            // Combine all responses for the final result
            const fullResponse = { 
                success: true,
                ...combinedResponse, 
                ...finalResponse
            };
            
            if (isReload) {
                this.handleApparatusReloadResult(fullResponse, filepath);
            } else {
                this.handleApparatusProcessingResult(fullResponse, filepath);
            }

        } catch (error) {
            this.showErrorPopup('Processing Error', `Failed to process apparatus: ${error.message}`);
        }
    }

    getProjectFileList() {
        // Return a list of available files in the project for path resolution
        const fileList = {};
        for (const [path, fileData] of this.projectFiles) {
            fileList[path] = {
                content: fileData.content,
                size: fileData.file?.size ?? fileData.content.length
            };
        }
        return fileList;
    }

    storeApparatusProcessingData(result, filename) {
        // Store apparatus data
        this.apparatusData = {
            entries: result.apparatus_entries || [],
            filename: filename,
            count: result.apparatus_count || 0
        };

        // Store leiths info if available (contains siglum for main text).
        // The backend's actual endpoints (/witnesses/load, /project/finalize)
        // key this 'leiths_info'; only the older single-shot /project/open
        // endpoint used the hyphenated 'leiths-info', so check both.
        if (result.leiths_info || result['leiths-info']) {
            this.leithsInfo = result.leiths_info || result['leiths-info'];
        }

        // Store witness order if available
        if (result.witness_order) {
            this.witnessOrder = result.witness_order;
        }

        // Store witness mapping if available
        if (result.witness_mapping) {
            this.witnessMapping = result.witness_mapping;
        }

        // Store the leithandschrift's synoptic prefix (e.g. "b"), used when building
        // corresp values for newly created apparatus entries - must not be hardcoded,
        // since the base witness's prefix varies per project.
        if (result.leiths_prefix) {
            this.leithsPrefix = result.leiths_prefix;
        }

        // Store synoptic map data from this load. Always replace (even with an
        // empty map) rather than only when non-empty - a freshly created
        // apparatus file legitimately has zero synoptic links until its
        // synoptic map is populated, and silently keeping a previous
        // project's synoptic map around causes stale location markers/counts
        // to bleed into the new project's display.
        if (result.synoptic_map !== undefined) {
            this.synopticMapData = {
                synoptic_map: result.synoptic_map,
                synoptic_wits: result.synoptic_wits || {},
                filename: `${filename} (embedded)`,
                count: result.synoptic_map_count || 0
            };
        }

        // Store synoptic map file path for the spreadsheet editor
        if (result.synoptic_file) {
            this.synopticMapFile = result.synoptic_file;
        }

        // Store main text data if available
        if (result.main_text) {
            this.mainTextData = {
                content: result.main_text,
                filename: filename
            };
        }

        // Store the base/leithandschrift witness file's own path (as authored
        // relative to the apparatus file) for the punctuation-editing feature,
        // which needs to resolve and rewrite that file directly - the same
        // leiths_path field /witnesses/load already returns and
        // /maintext/generate already consumes (see processApparatusInSteps).
        if (result.leiths_path) {
            this.currentBaseTextPath = result.leiths_path;
        }
    }

    handleApparatusProcessingResult(result, filename) {
        this.storeApparatusProcessingData(result, filename);

        // Refresh display with apparatus, synoptic map, and main text data
        this.refreshDisplay();
    }

    handleApparatusReloadResult(result, filename) {
        this.storeApparatusProcessingData(result, filename);

        // Unlike handleApparatusProcessingResult, don't go through
        // refreshDisplay() - it closes and recreates the project tab, which
        // would reset tab.currentEntryIndex back to 0 and lose the user's
        // place. Update the existing tab and its DOM in place instead.
        const projectTab = Array.from(this.tabs.values()).find(t => t.type === 'project');
        if (!projectTab) {
            // Shouldn't happen for a reload (a project must already be open), but fall back safely.
            this.refreshDisplay();
            return;
        }

        projectTab.apparatusData = this.apparatusData;
        projectTab.synopticMapData = this.synopticMapData;
        projectTab.mainTextData = this.mainTextData;
        if (projectTab.data) {
            projectTab.data.baseTextPath = this.currentBaseTextPath;
        }

        // A manual reload (the toolbar's reload button, or the apparatus
        // finishing a create/update elsewhere) always replaces the main text
        // DOM with the fresh plain render below - exit any in-progress
        // punctuation-edit overlay for this tab first so its now-stale
        // this.punctContainers/button state don't linger past that replace.
        if (this.punctuationEditMode && this.punctuationEditTabId === projectTab.id) {
            this.punctuationEditMode = false;
            this.punctuationEditTabId = null;
            this.punctContainers = null;
            this.mainTextDataStale = false;
            this.updateEditPunctuationButton(projectTab.id);
        }

        const mainTextContent = document.getElementById(`main-text-content-${projectTab.id}`);
        if (mainTextContent && this.mainTextData) {
            mainTextContent.innerHTML = this.mainTextData.content;
        }

        const mainTextHeading = document.getElementById(`main-text-heading-${projectTab.id}`);
        if (mainTextHeading) {
            mainTextHeading.textContent = this.getMainTextHeading();
        }

        // Reuses the same merge/position-preservation logic already used
        // after create/update/delete of an apparatus entry.
        this.refreshApparatusEntriesInTab(projectTab.id, this.apparatusData.entries);
    }

    // ---- Punctuation editing (Base Text panel "Edit Punctuation" toggle) ----
    //
    // Fully additive: the default (non-edit-mode) Base Text render always
    // comes straight from this.mainTextData.content, exactly as before this
    // feature existed. Entering edit mode swaps each line's already-rendered
    // .tei-container-content in place for an interactive token overlay built
    // from /api/punctuation/edit-tokens; exiting restores the pristine HTML
    // untouched. Saved edits go straight to the base text's own XML file on
    // disk (see backend/punctuation.py) - never through the apparatus file.

    async togglePunctuationEditMode(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        if (this.punctuationEditMode && this.punctuationEditTabId === tabId) {
            // Exiting: resync the cached plain render with whatever was saved
            // during this session (cheap - a single /maintext/generate call,
            // not a full apparatus/synoptic reprocess, since punctuation edits
            // never touch the apparatus or synoptic map) before restoring it.
            if (this.mainTextDataStale) {
                this.updateStatus('Saving punctuation view...');
                await this.refreshMainTextData(tabId);
            }
            this.punctuationEditMode = false;
            this.punctuationEditTabId = null;
            this.punctContainers = null;

            const mainTextContent = document.getElementById(`main-text-content-${tabId}`);
            if (mainTextContent && this.mainTextData) {
                mainTextContent.innerHTML = this.mainTextData.content;
            }
            this.updateEditPunctuationButton(tabId);
            this.updateStatus('Punctuation editing disabled');
            return;
        }

        // Mutually exclusive with the Location Details entry creation/editing
        // machinery - both mutate different files with different anchor
        // schemes, and letting them overlap would be confusing at best.
        if (this.creationMode || this.editMode) {
            this.updateStatus('Finish or cancel the current apparatus entry edit before editing punctuation.', 'error');
            return;
        }

        if (!tab.data || !tab.data.baseTextPath) {
            this.updateStatus('No base text file available to edit punctuation for.', 'error');
            return;
        }

        try {
            this.updateStatus('Loading punctuation editor...');
            const response = await this.apiRequest('/punctuation/edit-tokens', {
                method: 'POST',
                body: JSON.stringify({
                    leiths_path: tab.data.baseTextPath,
                    apparatus_filepath: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory
                })
            });

            this.punctContainers = new Map((response.containers || []).map(c => [c.container_id, c]));
            this.punctuationEditMode = true;
            this.punctuationEditTabId = tabId;
            this.mainTextDataStale = false;

            this.renderPunctuationOverlay(tabId);
            this.updateEditPunctuationButton(tabId);
            this.updateStatus('Punctuation editing enabled - click a mark or a gap between words to edit it.');
        } catch (error) {
            this.showErrorPopup('Punctuation Editor Error', `Failed to load punctuation data: ${error.message}`);
        }
    }

    updateEditPunctuationButton(tabId) {
        const btn = document.getElementById(`edit-punctuation-btn-${tabId}`);
        if (!btn) return;
        const active = this.punctuationEditMode && this.punctuationEditTabId === tabId;
        btn.textContent = active ? 'Done Editing Punctuation' : 'Edit Punctuation';
        btn.classList.toggle('active', active);
    }

    // Re-fetches the plain (non-edit) Base Text HTML for the current base
    // text file and refreshes this.mainTextData/tab.mainTextData with it -
    // reuses /maintext/generate exactly as processApparatusInSteps does, so
    // it stays byte-for-byte the same rendering path the default view has
    // always used; it does not touch the apparatus or synoptic map.
    async refreshMainTextData(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;
        try {
            const response = await this.apiRequest('/maintext/generate', {
                method: 'POST',
                body: JSON.stringify({
                    leiths_path: tab.data.baseTextPath,
                    apparatus_filepath: tab.data.apparatusFile
                })
            });
            if (response.success && response.has_main_text) {
                this.mainTextData = {
                    content: response.main_text,
                    filename: this.mainTextData ? this.mainTextData.filename : tab.data.filename
                };
                tab.mainTextData = this.mainTextData;
            }
        } catch (error) {
            // Non-fatal: the on-disk file is already correct from the save(s)
            // that ran - only this cached HTML preview would stay briefly
            // stale (it's retried the next time edit mode is entered/exited).
        }
        this.mainTextDataStale = false;
    }

    // Replaces every addressable line's .tei-container-content with an
    // interactive token overlay. Lines with no xml:id (a pre-existing data
    // gap, e.g. an <l> inside a reconstructed hc:EditorialAdditionSpan) have
    // no entry in this.punctContainers and are simply left as their static
    // rendering - not editable, matching this feature's scope.
    renderPunctuationOverlay(tabId, onlyContainerId = null) {
        const mainTextContent = document.getElementById(`main-text-content-${tabId}`);
        if (!mainTextContent || !this.punctContainers) return;

        mainTextContent.querySelectorAll('.tei-container-n[data-container-id]').forEach(nEl => {
            const containerId = nEl.getAttribute('data-container-id');
            if (onlyContainerId && containerId !== onlyContainerId) return;

            const contentEl = nEl.nextElementSibling;
            if (!contentEl || !contentEl.classList.contains('tei-container-content')) return;

            const containerTokens = this.punctContainers.get(containerId);
            if (!containerTokens) return;

            contentEl.dataset.containerId = containerId;
            contentEl.innerHTML = this.buildPunctuationOverlayHTML(containerTokens);
        });
    }

    // Builds the plain-word-spans + boundary-marks markup for one container.
    // A gap of N marks has N+1 "slots" (before mark 0, between each pair,
    // after the last mark) - each independently may or may not carry a
    // space in the real source (a mark's own spacing is not inferrable from
    // its character - e.g. the same semicolon is sometimes followed by a
    // space, sometimes not). Every slot renders a literal space when the
    // data says one is there, plus an always-visible small clickable
    // .punct-slot affordance for inserting a mark or toggling that space.
    buildPunctuationOverlayHTML(containerTokens) {
        const { tokens, boundaries } = containerTokens;

        const renderSlot = (boundary, slotIndex, hasSpace) => {
            if (!boundary.editable) return hasSpace ? ' ' : '';
            const afterAttr = boundary.after_w_id ?? '';
            const spaceChar = hasSpace ? ' ' : '';
            return `${spaceChar}<span class="punct-slot" data-after-w-id="${this.escapeHtml(afterAttr)}" data-slot="${slotIndex}" data-has-space="${hasSpace ? '1' : '0'}" title="Insert punctuation or toggle the space here">·</span>`;
        };

        const renderMark = (boundary, mark) => {
            const isEmpty = mark.text === '';
            const label = isEmpty ? '∅' : this.escapeHtml(mark.text);
            if (!boundary.editable) {
                return `<span class="punct-mark punct-mark-readonly${isEmpty ? ' punct-mark-empty' : ''}">${label}</span>`;
            }
            const afterAttr = boundary.after_w_id ?? '';
            return `<span class="punct-mark${isEmpty ? ' punct-mark-empty' : ''}" data-after-w-id="${this.escapeHtml(afterAttr)}" data-occurrence="${mark.occurrence}" data-has-space="${mark.space_before ? '1' : '0'}">${label}</span>`;
        };

        const renderBoundary = (boundary) => {
            if (!boundary) return '';
            let out = '';
            boundary.marks.forEach((mark, i) => {
                out += renderSlot(boundary, i, mark.space_before);
                out += renderMark(boundary, mark);
            });
            out += renderSlot(boundary, boundary.marks.length, boundary.space_before_next_word);
            return out;
        };

        let html = renderBoundary(boundaries[0]);
        tokens.forEach((tok, i) => {
            html += `<span class="punct-word">${this.escapeHtml(tok.text)}</span>`;
            html += renderBoundary(boundaries[i + 1]);
        });
        return html;
    }

    // kind: 'mark' (an existing .punct-mark was clicked - Change/Remove,
    // plus a "space before this mark" checkbox) or 'slot' (a .punct-slot
    // was clicked - Insert a new mark here, plus "space before"/"space
    // after" checkboxes for the two slots the new mark would sit between;
    // confirming with no mark text just toggles the slot's own space).
    openPunctuationPicker(tabId, anchorEl, kind) {
        this.closePunctuationPicker();

        const contentEl = anchorEl.closest('.tei-container-content[data-container-id]');
        if (!contentEl) return;
        const containerId = contentEl.dataset.containerId;
        const containerTokens = this.punctContainers ? this.punctContainers.get(containerId) : null;
        if (!containerTokens) return;

        const afterWId = anchorEl.dataset.afterWId || null;
        const hasSpace = anchorEl.dataset.hasSpace === '1';
        const occurrence = kind === 'mark' ? parseInt(anchorEl.dataset.occurrence, 10) : null;
        const slot = kind === 'slot' ? parseInt(anchorEl.dataset.slot, 10) : null;
        const currentText = kind === 'mark' ? (anchorEl.textContent === '∅' ? '' : anchorEl.textContent) : '';

        const commonMarks = ['.', ',', ';', ':', '!', '?', '‹', '›', '‘', '’'];

        const picker = document.createElement('div');
        picker.className = 'punct-picker';
        picker.innerHTML = `
            <div class="punct-picker-marks">
                ${commonMarks.map(m => `<button type="button" data-mark="${this.escapeHtml(m)}">${this.escapeHtml(m)}</button>`).join('')}
            </div>
            <div class="punct-picker-input-row">
                <input type="text" class="punct-picker-input" value="${this.escapeHtml(currentText)}" placeholder="mark" maxlength="8">
                <button type="button" class="punct-picker-save">${kind === 'mark' ? 'Change' : 'Insert'}</button>
            </div>
            <div class="punct-picker-spaces">
                ${kind === 'mark'
                    ? `<label><input type="checkbox" class="punct-picker-space-before" ${hasSpace ? 'checked' : ''}> Space before this mark</label>`
                    : `<label><input type="checkbox" class="punct-picker-space-before" ${hasSpace ? 'checked' : ''}> Space before</label>
                       <label><input type="checkbox" class="punct-picker-space-after"> Space after</label>`}
            </div>
            <div class="punct-picker-actions">
                ${kind === 'mark' ? '<button type="button" class="punct-picker-remove">Remove</button>' : '<span></span>'}
                <button type="button" class="punct-picker-cancel">Cancel</button>
            </div>
        `;
        document.body.appendChild(picker);

        const rect = anchorEl.getBoundingClientRect();
        const pickerRect = picker.getBoundingClientRect();
        let left = rect.left;
        let top = rect.bottom + 4;
        if (left + pickerRect.width > window.innerWidth - 8) {
            left = Math.max(8, window.innerWidth - pickerRect.width - 8);
        }
        if (top + pickerRect.height > window.innerHeight - 8) {
            top = Math.max(8, rect.top - pickerRect.height - 4);
        }
        picker.style.left = `${left}px`;
        picker.style.top = `${top}px`;

        const input = picker.querySelector('.punct-picker-input');
        const spaceBeforeBox = picker.querySelector('.punct-picker-space-before');
        const spaceAfterBox = picker.querySelector('.punct-picker-space-after');

        const submit = () => {
            const text = input.value;
            if (kind === 'mark') {
                this.submitPunctuationEdit(tabId, containerId, {
                    afterWId, occurrence, action: 'change',
                    newText: text, spaceBefore: spaceBeforeBox.checked
                });
            } else if (text && text.trim()) {
                this.submitPunctuationEdit(tabId, containerId, {
                    afterWId, slot, action: 'insert', newText: text,
                    spaceBefore: spaceBeforeBox.checked, spaceAfter: spaceAfterBox.checked
                });
            } else {
                this.submitPunctuationEdit(tabId, containerId, {
                    afterWId, slot, action: 'set_space', spaceBefore: spaceBeforeBox.checked
                });
            }
        };

        picker.querySelectorAll('[data-mark]').forEach(btn => {
            btn.addEventListener('click', () => {
                input.value = btn.getAttribute('data-mark');
                submit();
            });
        });

        picker.querySelector('.punct-picker-save').addEventListener('click', submit);

        const removeBtn = picker.querySelector('.punct-picker-remove');
        if (removeBtn) {
            removeBtn.addEventListener('click', () => {
                this.submitPunctuationEdit(tabId, containerId, { afterWId, occurrence, action: 'remove' });
            });
        }

        picker.querySelector('.punct-picker-cancel').addEventListener('click', () => this.closePunctuationPicker());

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            } else if (e.key === 'Escape') {
                this.closePunctuationPicker();
            }
        });
        input.focus();
        input.select();

        // Dismiss on outside click - deferred so the click that opened the
        // picker doesn't immediately close it via this same listener.
        this._punctPickerOutsideHandler = (e) => {
            if (!picker.contains(e.target)) this.closePunctuationPicker();
        };
        setTimeout(() => document.addEventListener('click', this._punctPickerOutsideHandler), 0);

        this._activePunctPicker = picker;
    }

    closePunctuationPicker() {
        if (this._activePunctPicker) {
            this._activePunctPicker.remove();
            this._activePunctPicker = null;
        }
        if (this._punctPickerOutsideHandler) {
            document.removeEventListener('click', this._punctPickerOutsideHandler);
            this._punctPickerOutsideHandler = null;
        }
    }

    // opts: { afterWId, action, occurrence, slot, newText, spaceBefore, spaceAfter }
    async submitPunctuationEdit(tabId, containerId, opts) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;
        const containerTokens = this.punctContainers ? this.punctContainers.get(containerId) : null;
        if (!containerTokens) return;

        const { afterWId, action, occurrence = null, slot = null, newText = null,
                spaceBefore = null, spaceAfter = null } = opts;

        if ((action === 'insert' || action === 'change') && (!newText || !newText.trim())) {
            this.updateStatus('Enter a punctuation mark first.', 'error');
            return;
        }

        this.closePunctuationPicker();

        try {
            const response = await this.apiRequest('/punctuation/save', {
                method: 'POST',
                body: JSON.stringify({
                    leiths_path: tab.data.baseTextPath,
                    apparatus_filepath: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    container_id: containerId,
                    signature: containerTokens.signature,
                    after_w_id: afterWId,
                    occurrence: occurrence,
                    slot: slot,
                    action: action,
                    new_text: newText,
                    space_before: spaceBefore,
                    space_after: spaceAfter
                })
            });

            if (response.error === 'stale' || response.success === false) {
                // Another edit changed this line since it was fetched - reload
                // the whole file's tokens fresh rather than risk applying this
                // edit to a since-shifted anchor.
                this.updateStatus('This line changed since it was loaded - refreshing...', 'error');
                const refreshed = await this.apiRequest('/punctuation/edit-tokens', {
                    method: 'POST',
                    body: JSON.stringify({
                        leiths_path: tab.data.baseTextPath,
                        apparatus_filepath: tab.data.apparatusFile,
                        project_directory: tab.data.projectDirectory
                    })
                });
                this.punctContainers = new Map((refreshed.containers || []).map(c => [c.container_id, c]));
                this.renderPunctuationOverlay(tabId);
                return;
            }

            this.punctContainers.set(containerId, response.container);
            this.renderPunctuationOverlay(tabId, containerId);
            this.mainTextDataStale = true;
            this.updateStatus('Punctuation saved.');
        } catch (error) {
            this.showErrorPopup('Punctuation Save Error', `Failed to save punctuation edit: ${error.message}`);
        }
    }

    handleSynopticMapProcessingResult(result, filename) {
        // Store synoptic map data        
        this.synopticMapData = {
            synoptic_map: result.synoptic_map || {},
            synoptic_wits: result.synoptic_wits || {},
            filename: filename,
            count: result.synoptic_map_count || 0
        };
        
        // Refresh display with both apparatus and synoptic map data
        this.refreshDisplay();
    }

    refreshDisplay() {
        const apparatusEntries = this.apparatusData ? this.apparatusData.entries : [];
        const synopticMap = this.synopticMapData ? this.synopticMapData.synoptic_map : {};
        
        // Merge apparatus entries with synoptic map to show complete list
        const completeEntries = this.mergeApparatusWithSynopticMap(apparatusEntries, synopticMap);

        // Gate on "a project was actually loaded" (this.apparatusData is only
        // ever set once a load succeeds), not on "it happens to have entries" -
        // a freshly created apparatus file with no <app> entries yet and an
        // unpopulated synoptic map is a legitimate, valid project state and
        // must still replace whatever was displayed before, just with an
        // empty apparatus panel - not silently leave a previous project's tab
        // on screen.
        if (this.apparatusData) {
            // Create or update project tab
            const projectName = this.getCurrentDisplayFilename();
            
            // Close existing project tab if any
            const existingProjectTab = Array.from(this.tabs.values()).find(tab => tab.type === 'project');
            if (existingProjectTab) {
                this.closeTab(existingProjectTab.id);
            }
            
            // Create new project tab
            const tabId = this.createTab('project', projectName, null, {
                apparatusEntries: completeEntries.length > 0 ? completeEntries : apparatusEntries,
                apparatusData: this.apparatusData,
                synopticMapData: this.synopticMapData,
                mainTextData: this.mainTextData,
                filename: projectName,
                // Add project paths for save functionality
                projectDirectory: this.currentProjectDirectory,
                apparatusFile: this.currentApparatusFile,
                baseTextPath: this.currentBaseTextPath,
                synopticMapFile: this.synopticMapFile
            });
            
            const apparatusCount = this.apparatusData ? this.apparatusData.count : 0;
            const totalLocations = Object.keys(synopticMap).length;
            const statusMessage = this.getStatusMessage(apparatusCount, totalLocations);
            this.updateStatus(statusMessage);
        } else {
            this.updateStatus('No data loaded');
        }
    }

    getMainTextHeading() {
        // Once leiths-info has loaded, append the base text's siglum.
        if (this.leithsInfo && this.leithsInfo.siglum) {
            return `Base Text (${this.leithsInfo.siglum})`;
        }
        return 'Base Text';
    }

    getCurrentDisplayFilename() {
        // Prefer the apparatus file's own <title>, same as the file-picker
        // labels (extractApparatusTitle) - more meaningful in a tab than a
        // raw path, and the content is already cached in projectFiles.
        if (this.currentApparatusFile) {
            const fileData = this.projectFiles.get(this.currentApparatusFile);
            const title = fileData && this.extractApparatusTitle(fileData.content);
            if (title) return title;
        }

        if (this.apparatusData && this.synopticMapData) {
            return `${this.apparatusData.filename} + ${this.synopticMapData.filename}`;
        } else if (this.apparatusData) {
            return this.apparatusData.filename;
        } else if (this.synopticMapData) {
            return this.synopticMapData.filename;
        }
        return 'No files loaded';
    }

    getStatusMessage(apparatusCount, totalLocations) {
        if (this.apparatusData && this.synopticMapData) {
            return `Loaded ${apparatusCount} apparatus entries from ${totalLocations} locations (apparatus + synoptic map)`;
        } else if (this.apparatusData) {
            return `Loaded ${apparatusCount} apparatus entries (apparatus only)`;
        } else if (this.synopticMapData) {
            return `Loaded ${totalLocations} locations (synoptic map only)`;
        }
        return 'No data loaded';
    }



    generateLocationHTML(loc, entries, activeSubentryIndex = 0) {
        const corresp = entries.length > 0 && entries[0].corresp ? entries[0].corresp : '';
        let html = `
        <div class="apparatus-display">
            <div class="classical-apparatus">
                <div class="classical-entry-group">`;

        // Show location as bold span
        html += `<span class="apparatus-loc-span" 
                    data-loc="${this.escapeHtml(loc)}" 
                    data-corresp="${this.escapeHtml(corresp)}">${this.escapeHtml(loc)}</span>`;
        
        // Check if there are any real (non-placeholder) entries in this group
        const hasRealEntries = entries.some(entry => !entry.is_placeholder);
        
        // Process each entry in this location group
        entries.forEach((entry, index) => {
            const isActive = index === activeSubentryIndex && !entry.is_placeholder;
            
            // Skip placeholder entries if there are real entries
            if (entry.is_placeholder && hasRealEntries) {
                return;
            }
            
            // Generated entries (an emendation in the base text that no <app>
            // records yet) aren't in the file: not draggable, flagged instead.
            const isGenerated = !!entry.is_generated;
            html += `<div class="classical-subentry${entry.is_placeholder ? ' placeholder-entry' : ''}${isGenerated ? ' generated-entry' : ''}${isActive ? ' active' : ''}" 
                         data-subentry-index="${index}" 
                         data-corresp="${this.escapeHtml(corresp)}"
                         draggable="${isGenerated ? 'false' : 'true'}"
                         data-entry-id="${entry.id || index}">`;
            
            // Add drag handle for sortable entries (only for non-placeholder entries)
            if (isGenerated) {
                html += '<span class="generated-entry-badge" title="Emendation or word division in the base text without an apparatus entry. Select it and click &quot;Create Entry&quot; to record it.">not saved</span>';
            } else if (!entry.is_placeholder) {
                html += '<span class="drag-handle" title="Drag to reorder">⋮⋮</span>';
            }
            
            // Handle placeholder entries (no apparatus data)
            if (entry.is_placeholder) {
                html += ' <span class="no-apparatus">(no apparatus)</span>';
            } else {
                // Lemma content
                if (entry.lemma && entry.lemma.text) {
                    const lemmaHtml = entry.lemma.html ?? this.escapeHtml(entry.lemma.text);
                    html += ` ${lemmaHtml}`;
                    html += ']';
                }

                // Readings with witnesses
                const readingParts = this.buildApparatusReadingParts(entry);
                if (readingParts.length > 0) {
                    // Join readings with commas (each part starts with a space)
                    html += readingParts.join(',');
                } else if (!entry.readings || entry.readings.length === 0) {
                    // When there is only lemma (not when the only readings
                    // are hidden hc:BaseTextSupportingVariant ones)
                    html += "<i>om. alii</i>"
                }
            }
            
            html += '</div>';

            // Note area - a sibling of (not nested in) the draggable subentry,
            // so text selection for italicizing doesn't fight with HTML5 drag.
            if (!entry.is_placeholder && entry.note) {
                html += this.renderNoteArea(entry);
            }
        });

        html += `
                </div>
            </div>
        </div>`;

        return html;
    }

    witnessIdsFromWit(wit) {
        // wit holds raw witness xml:id references (e.g. "#bb #ba"), not
        // display-ready sigla.
        return (wit || '').replace(/#/g, '').trim().split(/\s+/).filter(Boolean);
    }

    formatSigla(witnessIds) {
        // xml:ids are conventionally lowercase even when the editorial siglum
        // has uppercase letters (id "bb" -> siglum "Bb"), so resolve each one.
        return witnessIds.map(id => this.witnessMapping?.[id]?.siglum || id).join(' ');
    }

    anaTokens(reading) {
        return (reading?.attributes?.ana || '').split(/\s+/).filter(Boolean);
    }

    getEntryRelevantWitnessIds(entry) {
        // Every non-base witness that has text at this entry's location -
        // the set "rel." (reliqui) stands for. Witnesses the synoptic map
        // only places via a left()/right() gap position (i.e. lacking the
        // line) are left out; without synoptic data, fall back to all
        // non-base witnesses declared in the apparatus.
        const mapping = this.witnessMapping || {};
        const isBase = id => mapping[id]?.synoptic_prefix === this.leithsPrefix;
        let ids = Object.keys(mapping).filter(id => !isBase(id));

        const locus = this.synopticMapData?.synoptic_map?.[entry.corresp];
        if (locus && Array.isArray(locus.target)) {
            const presentPrefixes = new Set(
                locus.target
                    .filter(t => !/:(left|right)\(/.test(t))
                    .map(t => t.split(':')[0])
            );
            ids = ids.filter(id => presentPrefixes.has(mapping[id]?.synoptic_prefix));
        }
        return ids;
    }

    allowsNoReadings(entry) {
        // Word divisions and text the editor deletes (surplus) can be
        // recorded without any other witness.
        return !!(entry && (entry.is_word_division || entry.is_surplus));
    }

    hasBaseReading(entry) {
        // Emendations and regularized word divisions in the base text: the
        // base text's own reading follows the lemma ("vertribe] ver tribe Bn").
        return !!(entry && (entry.is_emendation || entry.is_word_division));
    }

    buildApparatusReadingParts(entry) {
        // One "reading sigla" string per displayed reading.
        //
        // Emendations and word divisions (hasBaseReading): the lemma shows the edited
        // text. Right after the bracket come the sigla of the readings
        // marked hc:CorrectionVariant (the source of the emendation) - merged
        // into one group, without their text and never abbreviated "rel.".
        // Then the base text's own uncorrected reading, attributed to the
        // base witness plus every hc:BaseTextSupportingVariant reading, then
        // all other readings ("*K*atzen] C, Tatzen A B, om. D"). Supporting
        // readings are never shown on their own - without an emendation they
        // merely agree with the lemma.
        //
        // A reading covering ALL remaining witnesses (at least two) is
        // abbreviated "rel." and moved last ("Tatzen] om. D, Katzen rel.").
        const witnessIdsOf = r => this.witnessIdsFromWit(r.attributes?.wit || r.wit);
        const hasBase = this.hasBaseReading(entry);
        const isCorrection = r => hasBase && this.anaTokens(r).includes('hc:CorrectionVariant');

        const correctionIds = [];
        (entry.readings || []).forEach(reading => {
            if (!isCorrection(reading)) return;
            witnessIdsOf(reading).forEach(id => {
                if (!correctionIds.includes(id)) correctionIds.push(id);
            });
        });

        const readings = [];
        if (hasBase && entry.base_reading) {
            readings.push({ reading: entry.base_reading, isBase: true });
        }
        (entry.readings || []).forEach((reading, readingIndex) => {
            if (this.anaTokens(reading).includes('hc:BaseTextSupportingVariant')) return;
            if (isCorrection(reading)) return;
            readings.push({ reading, isBase: false, readingIndex });
        });

        const relevant = this.getEntryRelevantWitnessIds(entry);
        const relevantSet = new Set(relevant);
        const isTransposition = (entry.readings || []).some(r => this.anaTokens(r).includes('hc:TranspositionVariant'));
        // An added verse is present only in the witnesses that add it, so
        // its reading always "covers everyone" - never abbreviate it as rel.
        const isVerseAddition = entry.is_verse_entry
            && (entry.readings || []).some(r => this.anaTokens(r).includes('hc:AdditionVariant'));

        let relIndex = -1;
        if (!isTransposition && !isVerseAddition) {
            const citedElsewhere = index => new Set([
                ...correctionIds,
                ...readings.filter((_, i) => i !== index).flatMap(r => witnessIdsOf(r.reading))
            ]);
            relIndex = readings.findIndex((r, index) => {
                if (r.isBase) return false;
                const ids = witnessIdsOf(r.reading);
                if (ids.length < 2 || !ids.every(id => relevantSet.has(id))) return false;
                const others = citedElsewhere(index);
                const remaining = relevant.filter(id => !others.has(id));
                return remaining.length === ids.length;
            });
        }

        const ordered = relIndex >= 0
            ? [...readings.filter((_, i) => i !== relIndex), readings[relIndex]]
            : readings;

        // A reading of several witnesses shows its main witness's text, and
        // that siglum comes first (the backend lists it first in wit). In a
        // saved entry, clicking another siglum makes that witness the main
        // one (see setMainWitness).
        const canChooseMain = !entry.is_generated && !entry.is_placeholder && !isTransposition && entry.id;

        const parts = ordered.map(({ reading, isBase, readingIndex }) => {
            const readingHtml = reading.html ?? this.escapeHtml(reading.text);
            const isRel = relIndex >= 0 && reading === readings[relIndex].reading;
            const ids = witnessIdsOf(reading);
            let siglaHtml;
            if (isRel) {
                siglaHtml = 'rel.';
            } else if (canChooseMain && !isBase && ids.length > 1) {
                siglaHtml = ids.map((id, i) => {
                    const siglum = this.escapeHtml(this.formatSigla([id]));
                    if (i === 0) {
                        return `<span class="apparatus-siglum apparatus-siglum-main" title="Main witness: the reading's text is taken from it">${siglum}</span>`;
                    }
                    return `<span class="apparatus-siglum clickable" title="Make main witness"
                                  data-entry-id="${entry.id}" data-reading-index="${readingIndex}"
                                  data-witness-id="${this.escapeHtml(id)}">${siglum}</span>`;
                }).join(' ');
            } else {
                siglaHtml = this.escapeHtml(this.formatSigla(ids));
            }
            let readingPart = ` ${readingHtml}`;
            if (siglaHtml) {
                readingPart += ` <em class="apparatus-witnesses">${siglaHtml}</em>`;
            }
            return readingPart;
        });

        if (correctionIds.length > 0) {
            parts.unshift(` <em class="apparatus-witnesses">${this.escapeHtml(this.formatSigla(correctionIds))}</em>`);
        }
        return parts;
    }

    async setMainWitness(tabId, siglumEl) {
        // Viewer shortcut: make a witness of a saved multi-witness reading
        // its main witness - its <ptr> moves first in the <rdg>, so the
        // reading shows its text and lists its siglum first.
        if (this.creationMode || this.editMode) return;
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;
        try {
            const response = await this.apiRequest('/apparatus/reading/main-witness', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    entry_index: parseInt(siglumEl.dataset.entryId) - 1,
                    reading_index: parseInt(siglumEl.dataset.readingIndex),
                    witness_id: siglumEl.dataset.witnessId
                })
            });
            if (!response.success) {
                this.showErrorPopup('Main Witness', response.error || 'Failed to set the main witness.');
                return;
            }
            this.refreshApparatusEntriesInTab(tabId, response.apparatus_entries);
        } catch (error) {
            this.showErrorPopup('Main Witness', `Error setting the main witness: ${error.message}`);
        }
    }

    renderNoteArea(entry) {
        // entry.id is 1-based (sequential position among <app> elements);
        // the backend indexes <app> elements 0-based, so convert here once.
        const entryIndex = (entry.id || 1) - 1;
        const note = entry.note;
        const readingIndexAttr = (note.reading_index === null || note.reading_index === undefined)
            ? '' : note.reading_index;

        return `<div class="apparatus-note"
                     contenteditable="true"
                     data-entry-index="${entryIndex}"
                     data-note-target="${this.escapeHtml(note.target)}"
                     data-note-reading-index="${readingIndexAttr}"
                     data-placeholder="+">${note.html || ''}</div><button type="button" class="apparatus-note-save-btn" title="Save note">&check;</button>`;
    }

    setupNoteEditing(tabId) {
        const content = document.getElementById(`apparatus-content-${tabId}`);
        if (!content) return;

        const noteEls = content.querySelectorAll('.apparatus-note');
        console.log(`[notes] setupNoteEditing(${tabId}): found ${noteEls.length} note area(s)`);

        noteEls.forEach(noteEl => {
            const saveBtn = noteEl.nextElementSibling;
            const hasSaveBtn = saveBtn && saveBtn.classList.contains('apparatus-note-save-btn');
            if (!hasSaveBtn) {
                console.warn('[notes] no save button found as nextElementSibling of', noteEl);
            }

            this.bindItalicShortcut(noteEl);

            // Show the save button only while the note is focused (per the
            // requested UX), and save on blur too as a fallback.
            noteEl.addEventListener('focus', () => {
                if (hasSaveBtn) saveBtn.style.display = 'inline-block';
            });

            noteEl.addEventListener('blur', () => {
                if (hasSaveBtn) saveBtn.style.display = 'none';
                console.log('[notes] blur -> saveEntryNote', { tabId, entryIndex: noteEl.getAttribute('data-entry-index') });
                this.saveEntryNote(tabId, noteEl);
            });

            if (hasSaveBtn) {
                // mousedown (not click) fires BEFORE the note field blurs, and
                // preventDefault() stops the button from stealing focus - so
                // the note stays focused and its current content is what gets
                // saved, rather than racing the blur handler above.
                saveBtn.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    console.log('[notes] save button mousedown -> saveEntryNote', { tabId, entryIndex: noteEl.getAttribute('data-entry-index') });
                    this.saveEntryNote(tabId, noteEl, saveBtn);
                });
            }
        });
    }

    // Ctrl/Cmd+I toggles italics in a contenteditable field; on save the
    // backend stores italics as <mentioned> (apparatus.py's html_note_to_tei).
    bindItalicShortcut(el) {
        el.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
                e.preventDefault();
                document.execCommand('italic');
            }
        });
    }

    // The apparatus introduction: a <desc>, first child of <listApp>, edited
    // in a dialog from Edit -> Apparatus Introduction... (native menu or the
    // HTML Edit dropdown). Italics only, like the entry notes.
    async openIntroductionDialog() {
        const tab = this.tabs.get(this.activeTabId);
        if (!tab || tab.type !== 'project' || !tab.data?.apparatusFile) {
            this.showErrorPopup('Apparatus Introduction', 'Open a project first.');
            return;
        }
        if (document.querySelector('.intro-dialog-overlay')) return;

        let response;
        try {
            response = await this.apiRequest('/apparatus/introduction', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory
                })
            });
        } catch (error) {
            this.showErrorPopup('Apparatus Introduction', `Could not read the introduction: ${error.message}`);
            return;
        }
        if (!response.success) {
            this.showErrorPopup('Apparatus Introduction', response.error || 'Could not read the introduction.');
            return;
        }

        const fileName = tab.data.apparatusFile.split('/').pop();
        const overlay = document.createElement('div');
        overlay.className = 'intro-dialog-overlay';
        const dialog = document.createElement('div');
        dialog.className = 'intro-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'intro-dialog-title');
        dialog.innerHTML = `
            <h3 id="intro-dialog-title">Apparatus Introduction</h3>
            <div class="intro-dialog-file">${this.escapeHtml(fileName)}</div>
            ${response.has_list_app
                ? `<div class="intro-dialog-editor" contenteditable="true" spellcheck="true"
                        data-placeholder="Introductory comment for the whole apparatus"></div>
                   <div class="intro-dialog-hint">Ctrl/Cmd+I: italics. Leave empty to remove the introduction.</div>`
                : `<p class="intro-dialog-message">This apparatus file has no &lt;listApp&gt; element, so it cannot hold an introduction.</p>`}
            <div class="intro-dialog-buttons">
                <button type="button" class="apparatus-btn apparatus-btn-secondary intro-dialog-cancel">${response.has_list_app ? 'Cancel' : 'Close'}</button>
                ${response.has_list_app ? '<button type="button" class="apparatus-btn intro-dialog-save">Save</button>' : ''}
            </div>`;
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const editor = dialog.querySelector('.intro-dialog-editor');
        const saveBtn = dialog.querySelector('.intro-dialog-save');
        const cancelBtn = dialog.querySelector('.intro-dialog-cancel');
        if (editor) {
            editor.innerHTML = response.introduction?.html || '';
            this.bindItalicShortcut(editor);
        }
        const initialHtml = editor ? editor.innerHTML : '';

        const close = () => {
            document.removeEventListener('keydown', onKeydown, true);
            overlay.remove();
        };
        const closeIfConfirmed = () => {
            if (editor && editor.innerHTML !== initialHtml
                && !confirm('Discard your changes to the apparatus introduction?')) {
                return;
            }
            close();
        };
        const onKeydown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeIfConfirmed();
            } else if (e.target === editor) {
                // Keep app-wide shortcuts (N, 1-9, ...) out of the editor.
                e.stopPropagation();
            }
        };
        document.addEventListener('keydown', onKeydown, true);
        cancelBtn.addEventListener('click', closeIfConfirmed);
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) closeIfConfirmed();
        });

        if (saveBtn) {
            saveBtn.addEventListener('click', async () => {
                saveBtn.disabled = true;
                try {
                    const saved = await this.apiRequest('/apparatus/introduction/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            apparatus_file: tab.data.apparatusFile,
                            project_directory: tab.data.projectDirectory,
                            html: editor.innerHTML.trim()
                        })
                    });
                    if (!saved.success) {
                        saveBtn.disabled = false;
                        this.showErrorPopup('Apparatus Introduction', saved.error || 'Failed to save the introduction.');
                        return;
                    }
                    close();
                    this.updateStatus(saved.introduction ? 'Introduction saved' : 'Introduction removed', 'success');
                } catch (error) {
                    saveBtn.disabled = false;
                    this.showErrorPopup('Apparatus Introduction', `Error saving the introduction: ${error.message}`);
                }
            });
        }

        (editor || cancelBtn).focus();
    }

    async openVerseTranspositionsDialog() {
        // Find every verse a witness has in another order than the base text
        // and let the editor choose which to write to the apparatus
        // ("33–36] ord. 35. 36. 33. 34 Bl"); see verse_transpositions.py.
        const tab = this.tabs.get(this.activeTabId);
        const title = 'Verse Transpositions';
        if (!tab || tab.type !== 'project' || !tab.data?.apparatusFile) {
            this.showErrorPopup(title, 'Open a project first.');
            return;
        }
        if (this.creationMode || this.editMode) {
            this.showErrorPopup(title, 'Finish or cancel the entry you are working on first.');
            return;
        }
        if (document.querySelector('.intro-dialog-overlay')) return;

        const request = {
            apparatus_file: tab.data.apparatusFile,
            project_directory: tab.data.projectDirectory
        };
        let response;
        try {
            response = await this.apiRequest('/apparatus/verse-transpositions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(request)
            });
        } catch (error) {
            this.showErrorPopup(title, `Could not look for verse transpositions: ${error.message}`);
            return;
        }
        if (!response.success) {
            this.showErrorPopup(title, response.error || 'Could not look for verse transpositions.');
            return;
        }

        const proposals = response.proposals || [];
        const preview = p => `${this.escapeHtml(p.label)}] ` + p.readings.map(r =>
            `<i>ord.</i> ${this.escapeHtml(r.order.join('. '))} `
            + `<em class="apparatus-witnesses">${this.escapeHtml(this.formatSigla(r.wit_ids))}</em>`).join(', ');
        const rows = proposals.map((p, i) => `
            <label class="vt-row${p.recorded ? ' vt-recorded' : ''}">
                <input type="checkbox" data-index="${i}" ${p.recorded ? 'disabled' : 'checked'}>
                <span class="vt-preview">${preview(p)}</span>
                ${p.recorded ? '<span class="vt-note">already in the apparatus</span>' : ''}
            </label>`).join('');
        const newCount = proposals.filter(p => !p.recorded).length;

        const overlay = document.createElement('div');
        overlay.className = 'intro-dialog-overlay';
        const dialog = document.createElement('div');
        dialog.className = 'intro-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'vt-dialog-title');
        dialog.innerHTML = `
            <h3 id="vt-dialog-title">${title}</h3>
            <div class="intro-dialog-file">${this.escapeHtml(tab.data.apparatusFile.split('/').pop())}</div>
            ${proposals.length
                ? `<p class="intro-dialog-message">Verses the witnesses have in another order than the base text. Select the ones to add to the apparatus.</p>
                   <div class="vt-list">${rows}</div>`
                : '<p class="intro-dialog-message">No verse transpositions found.</p>'}
            <div class="intro-dialog-buttons">
                <button type="button" class="apparatus-btn apparatus-btn-secondary intro-dialog-cancel">${newCount ? 'Cancel' : 'Close'}</button>
                ${newCount ? '<button type="button" class="apparatus-btn intro-dialog-save"></button>' : ''}
            </div>`;
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const addBtn = dialog.querySelector('.intro-dialog-save');
        const cancelBtn = dialog.querySelector('.intro-dialog-cancel');
        const checked = () => [...dialog.querySelectorAll('.vt-list input:checked')]
            .map(box => proposals[parseInt(box.dataset.index, 10)]);
        const updateAddButton = () => {
            if (!addBtn) return;
            const n = checked().length;
            addBtn.textContent = `Add selected (${n})`;
            addBtn.disabled = n === 0;
        };
        updateAddButton();
        dialog.querySelectorAll('.vt-list input').forEach(box => box.addEventListener('change', updateAddButton));

        const close = () => {
            document.removeEventListener('keydown', onKeydown, true);
            overlay.remove();
        };
        const onKeydown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
            } else if (dialog.contains(e.target)) {
                e.stopPropagation(); // keep app-wide shortcuts out of the dialog
            }
        };
        document.addEventListener('keydown', onKeydown, true);
        cancelBtn.addEventListener('click', close);
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) close();
        });

        if (addBtn) {
            addBtn.addEventListener('click', async () => {
                addBtn.disabled = true;
                try {
                    const written = await this.apiRequest('/apparatus/verse-transpositions/write', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ...request, targets: checked().map(p => p.target) })
                    });
                    if (!written.success) {
                        updateAddButton();
                        this.showErrorPopup(title, written.error || 'Failed to add the verse transpositions.');
                        return;
                    }
                    close();
                    this.refreshApparatusEntriesInTab(this.activeTabId, written.apparatus_entries);
                    const n = written.written;
                    this.updateStatus(`${n} verse transposition${n === 1 ? '' : 's'} added`, 'success');
                } catch (error) {
                    updateAddButton();
                    this.showErrorPopup(title, `Error adding the verse transpositions: ${error.message}`);
                }
            });
        }

        (addBtn || cancelBtn).focus();
    }

    async saveEntryNote(tabId, noteEl, saveBtn) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) {
            console.warn('[notes] saveEntryNote aborted: no tab/tab.data', { tabId, tab });
            this.updateStatus('Could not save note: no active project tab', 'error');
            return;
        }

        const entryIndex = parseInt(noteEl.getAttribute('data-entry-index'), 10);
        const target = noteEl.getAttribute('data-note-target');
        const readingIndexAttr = noteEl.getAttribute('data-note-reading-index');
        const readingIndex = readingIndexAttr === '' ? null : parseInt(readingIndexAttr, 10);
        const noteHtml = noteEl.innerHTML.trim();

        this.updateStatus('Saving note...');
        console.log('[notes] saveEntryNote request', {
            apparatus_file: tab.data.apparatusFile,
            project_directory: tab.data.projectDirectory,
            entry_index: entryIndex, target, reading_index: readingIndex, note_html: noteHtml
        });

        try {
            const response = await this.apiRequest('/apparatus/note/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    entry_index: entryIndex,
                    target: target,
                    reading_index: readingIndex,
                    note_html: noteHtml
                })
            });

            console.log('[notes] saveEntryNote response', response);

            if (!response.success) {
                console.error('Failed to save note:', response.error);
                this.updateStatus(`Failed to save note: ${response.error || 'unknown error'}`, 'error');
                this.showErrorPopup('Save Failed', response.error || 'Failed to save the note.');
                return;
            }

            // /apparatus/note/save only returns {success}, not a fresh
            // entries list (unlike create/update/delete) - update the
            // in-memory entry directly so the saved note is still there when
            // the user navigates away and back, without needing a full
            // server round-trip refresh.
            this.updateLocalNoteState(tab, entryIndex, target, readingIndex, noteHtml, noteEl.textContent.trim());

            this.updateStatus('Note saved');
            if (saveBtn) {
                saveBtn.classList.add('just-saved');
                setTimeout(() => saveBtn.classList.remove('just-saved'), 600);
            }
        } catch (error) {
            console.error('Error saving note:', error);
            this.updateStatus(`Error saving note: ${error.message}`, 'error');
            this.showErrorPopup('Save Failed', `Error saving note: ${error.message}`);
        }
    }

    updateLocalNoteState(tab, entryIndex, target, readingIndex, noteHtml, noteText) {
        // entry.id is 1-based; entryIndex (sent to the backend) is 0-based -
        // same conversion as renderNoteArea, inverted.
        // A whole-verse entry over several verses is listed once per verse (copies with
        // the same id, see apparatus.py's _repeat_at_spanned_loci): update all.
        const entries = (tab.apparatusEntries || []).filter(e => (e.id - 1) === entryIndex && e.note);
        if (entries.length === 0) {
            console.warn('[notes] updateLocalNoteState: could not find entry to update', { entryIndex });
            return;
        }
        entries.forEach(entry => {
            entry.note.html = noteHtml;
            entry.note.text = noteText;
            entry.note.target = target;
            entry.note.reading_index = readingIndex;
        });
    }

    updateNavigationControls() {
        if (!this.activeTabId) return;
        const tab = this.tabs.get(this.activeTabId);
        if (!tab) return;
        
        const counter = document.getElementById(`apparatus-counter-${this.activeTabId}`);
        const prevBtn = document.querySelector(`button[data-tab="${this.activeTabId}"].apparatus-prev`);
        const nextBtn = document.querySelector(`button[data-tab="${this.activeTabId}"].apparatus-next`);
        
        // Update counter
        if (counter && tab.entryKeys) {
            counter.textContent = `${tab.currentEntryIndex + 1} / ${tab.entryKeys.length}`;
        }
        
        // Update button states
        if (prevBtn && tab.entryKeys) {
            prevBtn.disabled = tab.currentEntryIndex === 0;
        }
        if (nextBtn && tab.entryKeys) {
            nextBtn.disabled = tab.currentEntryIndex === tab.entryKeys.length - 1;
        }
    }


    mergeApparatusWithSynopticMap(apparatusEntries, synopticMap) {
        
        // Create a map of apparatus entries by corresp for quick lookup
        const apparatusMap = {};
        apparatusEntries.forEach(entry => {
            const corresp = entry.corresp;
            if (corresp !== undefined && corresp !== null) {
                // Convert to string to match synoptic map keys
                const correspKey = String(corresp);
                if (!apparatusMap[correspKey]) {
                    apparatusMap[correspKey] = [];
                }
                apparatusMap[correspKey].push(entry);
            }
        });
        
        
        // Create complete entries list based on synoptic map
        const completeEntries = [];
        
        // If we have synoptic map, use all corresp values as potential entries
        if (Object.keys(synopticMap).length > 0) {
            Object.keys(synopticMap).forEach(corresp => {
                const correspKey = String(corresp);
                if (apparatusMap[correspKey]) {
                    // This corresp has apparatus data
                    apparatusMap[correspKey].forEach(entry => {
                        completeEntries.push({
                            ...entry,
                        });
                    });
                } else {
                    // This corresp has no apparatus data, create placeholder
                    const synopticData = synopticMap[corresp];
                    completeEntries.push({
                        corresp: corresp,
                        loc: synopticData.n || synopticData['n'] || corresp,
                        lemma: null,
                        readings: [],
                        is_placeholder: true
                    });
                }
            });
        } else {
            // No synoptic map, just return apparatus entries as before
            return apparatusEntries;
        }
        
        return completeEntries;
    }

    // Orders a tab's entry keys (loci) in reading order: by the base-text
    // position the synoptic map gives each locus ('order'), falling back to
    // the numeric location label - labels like "Head" don't sort, and the
    // map's <link>s can come in any order.
    entryKeyComparator(tab) {
        const loci = tab.synopticMapData?.synoptic_map || this.synopticMapData?.synoptic_map || {};
        const orderOf = key => loci[key]?.order;
        const numOf = key => parseInt(tab.groupedEntries[key][0]?.loc || '') || 0;
        return (a, b) => {
            const orderA = orderOf(a);
            const orderB = orderOf(b);
            if (typeof orderA === 'number' && typeof orderB === 'number') {
                return orderA - orderB;
            }
            return numOf(a) - numOf(b);
        };
    }

    groupEntriesByCorresp(apparatusEntries) {
        const grouped = {};
        
        apparatusEntries.forEach(entry => {
            const corresp = entry.corresp || '(no corresp)';
            if (!grouped[corresp]) {
                grouped[corresp] = [];
            }
            grouped[corresp].push(entry);
        });
        
        return grouped;
    }

    groupEntriesByLoc(apparatusEntries) {
        const grouped = {};
        
        apparatusEntries.forEach(entry => {
            const loc = entry.loc || '(no loc)';
            if (!grouped[loc]) {
                grouped[loc] = [];
            }
            grouped[loc].push(entry);
        });
        
        return grouped;
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    getSiglumForWitness(witnessId) {
        // Get siglum from synoptic_wits mapping if available
        if (this.synopticMapData && this.synopticMapData.synoptic_wits) {
            const witInfo = this.synopticMapData.synoptic_wits[witnessId];
            if (witInfo && witInfo.siglum) {
                return witInfo.siglum;
            }
        }
        // Fallback to witness ID if no siglum found
        return witnessId;
    }

    createSynLine(siglum, data, isBaseText = false, diplomaticVisible = false) {
        const escapedSiglum = this.escapeHtml(siglum);
        const escapedLineId = this.escapeHtml(data.lineId);

        if (!isBaseText) {
            return `<div class="syn-line">
                        <div class="syn-line-wit" data-line-id="${escapedLineId}">
                            ${escapedSiglum}:
                        </div>
                        <div class="syn-line-content">${data.text}</div>
                    </div>`;
        }

        // Base text (Leithandschrift): show the regularized reading as the
        // primary text, with the diplomatic reading available in a
        // collapsed, non-interactive row right below via the toggle button -
        // see createSynLine's caller (showLocationDetailsForTab) and
        // toggleDiplomaticRow. The diplomatic row deliberately has NO
        // data-line-id on its wit label and is a SIBLING (not nested inside)
        // the base row - both required so the token click/highlight/
        // selection logic (which resolves witness identity via
        // getWitnessInfoFromLine's data-line-id lookup) ignores it entirely,
        // despite it duplicating the same data-token-id values.
        const regText = (data.regText !== undefined && data.regText !== null) ? data.regText : data.text;
        // diplomaticVisible carries the user's last toggle choice across
        // re-renders (e.g. moving to a different verse), so it doesn't reset
        // to hidden every time showLocationDetailsForTab rebuilds this panel.
        const hiddenAttr = diplomaticVisible ? '' : 'hidden';
        const openClass = diplomaticVisible ? ' syn-diplomatic-toggle-open' : '';
        return `<div class="syn-line-group syn-line-group-base">
                    <div class="syn-line syn-line-base">
                        <div class="syn-line-wit syn-line-wit-base" data-line-id="${escapedLineId}">
                            ${escapedSiglum}:
                            <button type="button" class="syn-diplomatic-toggle${openClass}" aria-expanded="${diplomaticVisible}"
                                    aria-label="Diplomatische Lesart ein-/ausblenden"
                                    title="Diplomatische Lesart ein-/ausblenden">
                                <span aria-hidden="true">&#9656;</span>
                            </button>
                        </div>
                        <div class="syn-line-content">${regText}</div>
                    </div>
                    <div class="syn-line syn-line-diplomatic" ${hiddenAttr}>
                        <div class="syn-line-wit">${escapedSiglum}:</div>
                        <div class="syn-line-content">${data.text}</div>
                    </div>
                </div>`;
    }

    toggleDiplomaticRow(button, tabId) {
        const group = button.closest('.syn-line-group-base');
        if (!group) return;
        const diplomaticRow = group.querySelector('.syn-line-diplomatic');
        if (!diplomaticRow) return;

        const isHidden = diplomaticRow.hasAttribute('hidden');
        if (isHidden) {
            diplomaticRow.removeAttribute('hidden');
        } else {
            diplomaticRow.setAttribute('hidden', '');
        }
        button.setAttribute('aria-expanded', String(isHidden));
        button.classList.toggle('syn-diplomatic-toggle-open', isHidden);

        // Persist the new state (isHidden here is the PRE-toggle value, i.e.
        // exactly the now-current visibility) on the tab so the next
        // showLocationDetailsForTab re-render (e.g. after navigating to a
        // different verse) restores it instead of resetting to hidden.
        const tab = this.tabs.get(tabId);
        if (tab) {
            tab.diplomaticRowVisible = isHidden;
        }
    }

    formatAttributes(attributes) {
        return Object.entries(attributes)
            .map(([key, value]) => `${key}="${value}"`)
            .join(', ');
    }

    isValidApparatusFile(xmlDoc) {
        // TODO: Add your validation logic for TEI apparatus files
        // This method should check if the XML structure contains the expected apparatus elements
        
        // Basic TEI structure check
        const teiRoot = xmlDoc.querySelector('TEI, tei');
        if (!teiRoot) {
            return false;
        }
        
        // Add more specific apparatus validation here based on your requirements
        // For now, just return true if it's a TEI file
        return true;
    }

    async saveAsFile() {
        const content = this.textarea.value;
        const defaultFilename = this.currentFile || 'document.xml';
        
        // Validate XML before saving
        if (!this.validateXML(content)) {
            return; // validateXML will show error popup
        }
        
        try {
            if (window.electronAPI?.isElectron) {
                // Native dialog - showSaveFilePicker() doesn't work when
                // triggered via a menu action (see electron/main.js's
                // dialog:save-file).
                const savedName = await window.electronAPI.saveFileDialog({ defaultFilename, content });
                if (savedName) {
                    this.currentFile = savedName;
                    this.updateStatus(`File saved as: ${savedName}`);
                }
                return;
            }

            // Try to use the modern File System Access API
            if ('showSaveFilePicker' in window) {
                const fileHandle = await window.showSaveFilePicker({
                    suggestedName: defaultFilename,
                    types: [{
                        description: 'XML files',
                        accept: { 'text/xml': ['.xml'] },
                    }, {
                        description: 'TEI files', 
                        accept: { 'application/tei+xml': ['.tei'] },
                    }, {
                        description: 'Text files',
                        accept: { 'text/plain': ['.txt'] },
                    }],
                });
                
                const writable = await fileHandle.createWritable();
                await writable.write(content);
                await writable.close();
                
                this.currentFile = fileHandle.name;
                // File name is now displayed in the tab title
                this.updateStatus(`File saved as: ${fileHandle.name}`);
            } else {
                // Fallback to download for browsers without File System Access API
                this.downloadFile(content, defaultFilename);
            }
        } catch (error) {
            if (error.name !== 'AbortError') {
                this.updateStatus('Save failed: ' + error.message, 'error');
            }
        }
    }
    
    downloadFile(content, defaultFilename) {
        // For Firefox and other browsers without File System Access API,
        // prompt for filename first
        const filename = prompt('Save file as:', defaultFilename);
        if (!filename) {
            return; // User cancelled
        }
        
        const blob = new Blob([content], { type: 'application/octet-stream' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        
        // Force download without opening in new tab
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        setTimeout(() => URL.revokeObjectURL(link.href), 100);
        
        // Update current file reference if save was successful
        this.currentFile = filename;
        // File name is now displayed in the tab title
        this.updateStatus(`File saved as: ${filename}`);
    }
    
    validateXML(content) {
        if (!content.trim()) {
            return true; // Empty content is valid
        }
        
        try {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(content, 'text/xml');
            
            // Check for parsing errors
            const errorNode = xmlDoc.querySelector('parsererror');
            if (errorNode) {
                const errorMsg = errorNode.textContent || 'Unknown XML parsing error';
                this.showErrorPopup('XML Parsing Error', errorMsg);
                return false;
            }
            
            return true;
        } catch (error) {
            this.showErrorPopup('XML Validation Error', error.message);
            return false;
        }
    }
    
    // Full step list for a from-disk project load. switchApparatusFile()
    // passes a reduced list (no "Reading project files") since it reuses
    // already-cached project files instead of reading anything from disk.
    static DEFAULT_LOADING_STEPS = [
        { id: 'step-reading', label: 'Reading project files' },
        { id: 'step-apparatus', label: 'Parsing apparatus file' },
        { id: 'step-witnesses', label: 'Loading witness mappings' },
        { id: 'step-synoptic', label: 'Processing synoptic map' },
        { id: 'step-maintext', label: 'Generating main text' },
        { id: 'step-display', label: 'Building interface' }
    ];

    showLoadingPopup(steps = null) {
        // A single loading sequence can call this more than once (e.g. to
        // hide the popup behind a file-picker popup and bring it back) -
        // reuse whichever step list the sequence already started with unless
        // a caller explicitly overrides it, and reapply any steps already
        // marked completed so a rebuild doesn't lose earlier progress marks.
        if (steps) {
            this.activeLoadingSteps = steps;
        } else if (!this.activeLoadingSteps) {
            this.activeLoadingSteps = HeiCritApp.DEFAULT_LOADING_STEPS;
        }

        // Remove existing loading popup if present
        const existingPopup = document.querySelector('.loading-overlay');
        if (existingPopup) {
            existingPopup.remove();
        }

        const overlay = document.createElement('div');
        overlay.className = 'loading-overlay';
        overlay.innerHTML = `
            <div class="loading-popup">
                <h3>Loading Project</h3>
                <p>Processing TEI files and building apparatus...</p>
                <div class="loading-spinner"></div>
                <div class="loading-steps">
                    ${this.activeLoadingSteps.map(s => `<div class="loading-step" id="${s.id}">${s.label}</div>`).join('')}
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        this.completedLoadingSteps.forEach(stepId => this.updateLoadingStep(stepId, 'completed'));
    }

    updateLoadingStep(stepId, status = 'active') {
        if (status === 'completed') {
            this.completedLoadingSteps.add(stepId);
        }
        const step = document.getElementById(stepId);
        if (step) {
            // Remove previous status classes
            step.classList.remove('active', 'completed');
            // Add new status
            if (status === 'completed') {
                step.classList.add('completed');
            } else if (status === 'active') {
                step.classList.add('active');
            }
        }
    }

    hideLoadingPopup() {
        const overlay = document.querySelector('.loading-overlay');
        if (overlay) {
            overlay.remove();
        }
    }

    // Extract a human-readable title from an apparatus/synoptic XML document,
    // for use as a picker label. Returns null if no title is present.
    extractApparatusTitle(xmlContent) {
        try {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(xmlContent, 'text/xml');
            if (xmlDoc.querySelector('parsererror')) {
                return null;
            }
            const titleEl = xmlDoc.querySelector('title[ana="hc:MainTitle"]') || xmlDoc.querySelector('title');
            const text = titleEl ? titleEl.textContent.trim() : '';
            return text || null;
        } catch (error) {
            return null;
        }
    }

    // Generic "choose one of several files" modal. candidates is an array of
    // { path, label, sublabel }. Exactly one of onSelect/onCancel is called.
    showFilePickerPopup({ title, description, candidates, onSelect, onCancel }) {
        this.hideFilePickerPopup();

        const overlay = document.createElement('div');
        overlay.className = 'picker-overlay';

        const popup = document.createElement('div');
        popup.className = 'picker-popup';

        const heading = document.createElement('h3');
        heading.textContent = title;
        popup.appendChild(heading);

        if (description) {
            const desc = document.createElement('p');
            desc.textContent = description;
            popup.appendChild(desc);
        }

        const list = document.createElement('div');
        list.className = 'picker-list';
        const sortedCandidates = [...candidates].sort((a, b) =>
            a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true })
        );
        sortedCandidates.forEach(candidate => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'picker-item';

            const label = document.createElement('div');
            label.className = 'picker-item-label';
            label.textContent = candidate.label;
            item.appendChild(label);

            const sublabel = document.createElement('div');
            sublabel.className = 'picker-item-sublabel';
            sublabel.textContent = candidate.sublabel;
            item.appendChild(sublabel);

            item.addEventListener('click', () => {
                overlay.remove();
                if (onSelect) onSelect(candidate);
            });

            list.appendChild(item);
        });
        popup.appendChild(list);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'apparatus-btn apparatus-btn-secondary picker-cancel-btn';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', () => {
            overlay.remove();
            if (onCancel) onCancel();
        });
        popup.appendChild(cancelBtn);

        overlay.appendChild(popup);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                overlay.remove();
                if (onCancel) onCancel();
            }
        });

        document.body.appendChild(overlay);
    }

    hideFilePickerPopup() {
        const overlay = document.querySelector('.picker-overlay');
        if (overlay) {
            overlay.remove();
        }
    }

    showFileLoadingPopup() {
        // Remove existing loading popup if present
        const existingPopup = document.querySelector('.file-loading-overlay');
        if (existingPopup) {
            existingPopup.remove();
        }

        const overlay = document.createElement('div');
        overlay.className = 'file-loading-overlay';
        overlay.innerHTML = `
            <div class="file-loading-popup">
                <h3>Opening File</h3>
                <p>Please wait while the file is being loaded...</p>
                <div class="loading-spinner"></div>
            </div>
        `;
        document.body.appendChild(overlay);
    }

    hideFileLoadingPopup() {
        const overlay = document.querySelector('.file-loading-overlay');
        if (overlay) {
            overlay.remove();
        }
    }

    showHighlightingDisabledPopup(fileSize) {
        // Create info modal for disabled highlighting
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1000;
        `;
        
        const dialog = document.createElement('div');
        dialog.style.cssText = `
            background: white;
            padding: 2rem;
            border-radius: 0.5rem;
            max-width: 400px;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        `;
        
        const fileSizeMB = (fileSize / (1024 * 1024)).toFixed(1);
        
        dialog.innerHTML = `
            <h3 style="margin: 0 0 1rem 0; color: #856404;">Large File Detected</h3>
            <p style="margin-bottom: 1rem;">This file is ${fileSizeMB} MB, which is quite large. Syntax highlighting has been disabled to improve performance and prevent the browser from becoming unresponsive.</p>
            <p style="margin-bottom: 1rem;">The file will be displayed as plain text, but all editing functionality remains available.</p>
            <button id="closeInfo" style="background: #28a745; color: white; border: none; padding: 0.5rem 1rem; border-radius: 0.25rem; cursor: pointer;">OK, Continue</button>
        `;
        
        modal.appendChild(dialog);
        document.body.appendChild(modal);
        
        // Close modal handlers
        const closeModal = () => document.body.removeChild(modal);
        document.getElementById('closeInfo').addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
        
        // Focus the OK button for better UX
        document.getElementById('closeInfo').focus();
    }

    showErrorPopup(title, message) {
        // Hide loading popup if showing
        this.hideLoadingPopup();
        
        // Create a simple error modal
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1000;
        `;
        
        const dialog = document.createElement('div');
        dialog.style.cssText = `
            background: white;
            padding: 2rem;
            border-radius: 0.5rem;
            max-width: 500px;
            max-height: 400px;
            overflow-y: auto;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        `;
        
        dialog.innerHTML = `
            <h3 style="margin: 0 0 1rem 0; color: #dc3545;">${title}</h3>
            <pre style="white-space: pre-wrap; font-family: monospace; background: #f8f9fa; padding: 1rem; border-radius: 0.25rem; margin: 1rem 0;">${message}</pre>
            <button id="closeError" style="background: #007bff; color: white; border: none; padding: 0.5rem 1rem; border-radius: 0.25rem; cursor: pointer;">Close</button>
        `;
        
        modal.appendChild(dialog);
        document.body.appendChild(modal);
        
        // Close modal handlers
        const closeModal = () => document.body.removeChild(modal);
        document.getElementById('closeError').addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
        
        this.updateStatus('XML parsing error - check document', 'error');
    }

    // Shows the content of a witness text <note> (transcription/text-
    // constitution remark) that's rendered inline as a ★ marker by
    // process_synoptic_token/process_synoptic_unit_for_comparison - clicking
    // the star pops this up rather than the note text appearing inline in
    // the reading, which would corrupt the transcription being displayed.
    showNotePopup(noteText) {
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1000;
        `;

        const dialog = document.createElement('div');
        dialog.style.cssText = `
            background: white;
            padding: 1.5rem;
            border-radius: 0.5rem;
            max-width: 500px;
            max-height: 400px;
            overflow-y: auto;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        `;

        dialog.innerHTML = `
            <h3 style="margin: 0 0 1rem 0; color: #d4a017;">★ Anmerkung</h3>
            <p style="white-space: pre-wrap; margin: 0 0 1rem 0;">${this.escapeHtml(noteText)}</p>
            <button id="closeNotePopup" style="background: #007bff; color: white; border: none; padding: 0.5rem 1rem; border-radius: 0.25rem; cursor: pointer;">Close</button>
        `;

        modal.appendChild(dialog);
        document.body.appendChild(modal);

        const closeModal = () => {
            document.body.removeChild(modal);
            document.removeEventListener('keydown', onKeydown);
        };
        const onKeydown = (e) => {
            if (e.key === 'Escape') closeModal();
        };

        document.getElementById('closeNotePopup').addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
        document.addEventListener('keydown', onKeydown);

        document.getElementById('closeNotePopup').focus();
    }

    // Shows a dedicated error for a synoptic map that was found but whose
    // content is invalid (e.g. <link> elements missing a base-text target),
    // listing the offending elements so the user can fix the file. Used
    // instead of the "choose another file" picker, since picking a different
    // file wouldn't fix a data error inside this one.
    showSynopticMapErrorPopup(error) {
        const lines = [error.message || 'The synoptic map file contains an error.'];

        if (Array.isArray(error.links) && error.links.length > 0) {
            const maxShown = 25;
            lines.push('');
            lines.push('Affected <link> elements:');
            error.links.slice(0, maxShown).forEach(target => {
                lines.push(`  <link target="${target}"/>`);
            });
            if (error.links.length > maxShown) {
                lines.push(`  ...and ${error.links.length - maxShown} more`);
            }
        }

        lines.push('');
        lines.push('Nothing was loaded. Use the "Edit Synoptic Map" toolbar button to open ' +
            'this file, correct the flagged links, save, then reload the apparatus.');

        this.showErrorPopup('Synoptic Map Error', this.escapeHtml(lines.join('\n')));
    }

    updateStatus(message, type = 'info') {
        const status = document.getElementById('status');
        status.textContent = message;
        status.className = type;
        
        if (type === 'error') {
            setTimeout(() => {
                status.textContent = 'Ready';
                status.className = '';
            }, 3000);
        }
    }

    async showLocationDetailsForTab(tabId, corresp) {
        const detailsContent = document.getElementById(`apparatus-details-content-${tabId}`);
        // Only the latest call may render: when moving on quickly (or
        // cancelling an edit and then moving), an earlier location's slower
        // response must not overwrite the new one.
        const request = this.locationDetailsRequest = (this.locationDetailsRequest || 0) + 1;
        
        // Find the synoptic map data for this corresp to get data-link
        const synopticMap = this.synopticMapData ? this.synopticMapData.synoptic_map : {};
        const synopticData = synopticMap[corresp];
        
        let message = ``;
        
        if (synopticData && synopticData.target) {
            // Use the target data as data-link for synoptic comparison
            const dataLink = synopticData.target.join(' ');
            
            try {
                const comparisonResponse = await this.apiRequest('/synoptic/compare', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        data_link: dataLink
                    })
                });
                
                if (comparisonResponse.success) {
                    // Create a mapping from synoptic prefix to comparison data
                    const prefixToData = {};
                    
                    if (comparisonResponse.comparison_data) {
                        // Use new format with explicit prefix mapping
                        comparisonResponse.comparison_data.forEach(item => {
                            prefixToData[item.prefix] = {
                                lineId: item.token,
                                text: item.text,
                                regText: item.reg_text
                            };
                        });
                    } else if (comparisonResponse.comparison_texts) {
                        // Fallback to old format (for backward compatibility) -
                        // no separate regularized rendering available here, so
                        // the base-text row just shows the diplomatic text.
                        comparisonResponse.comparison_texts.forEach((text, index) => {
                            const lineId = synopticData.target[index] || `Witness ${index + 1}`;
                            const synopticPrefix = lineId.includes(':') ? lineId.split(':')[0] : lineId;

                            prefixToData[synopticPrefix] = {
                                lineId: lineId,
                                text: text,
                                regText: text
                            };
                        });
                    }
                    
                    // Display in apparatus witness order, filtering to only included witnesses
                    const synLineEntries = [];
                    if (this.witnessOrder && this.witnessOrder.length > 0 && this.witnessMapping) {
                        this.witnessOrder.forEach(witnessId => {
                            // Get synoptic prefix from witness mapping
                            const mappingInfo = this.witnessMapping[witnessId];
                            if (mappingInfo && mappingInfo.synoptic_prefix) {
                                const synopticPrefix = mappingInfo.synoptic_prefix;
                                if (prefixToData[synopticPrefix]) {
                                    synLineEntries.push({
                                        siglum: mappingInfo.siglum || synopticPrefix,
                                        data: prefixToData[synopticPrefix],
                                        isBaseText: synopticPrefix === this.leithsPrefix
                                    });
                                }
                            }
                        });
                    } else {
                        // Fallback to original order if no witness order available
                        Object.entries(prefixToData).forEach(([synopticPrefix, data]) => {
                            synLineEntries.push({
                                siglum: this.getSiglumForWitness(synopticPrefix),
                                data,
                                isBaseText: synopticPrefix === this.leithsPrefix
                            });
                        });
                    }

                    // Base text (Leithandschrift) always leads, everyone else
                    // keeps their existing relative order (stable sort).
                    synLineEntries.sort((a, b) => (b.isBaseText ? 1 : 0) - (a.isBaseText ? 1 : 0));
                    const tabForToggleState = this.tabs.get(tabId);
                    const diplomaticVisible = !!(tabForToggleState && tabForToggleState.diplomaticRowVisible);
                    synLineEntries.forEach(entry => {
                        message += this.createSynLine(entry.siglum, entry.data, entry.isBaseText, diplomaticVisible);
                    });
                } else {
                    message += '<strong>Synoptic Comparison:</strong> Error loading comparison data<br>';
                }
            } catch (error) {
                console.error('Error loading synoptic comparison:', error);
                message += '<strong>Synoptic Comparison:</strong> Error loading comparison data<br>';
            }
        } else {
            message += '<strong>Synoptic Comparison:</strong> No synoptic data available for this location<br>';
        }
        
        if (request !== this.locationDetailsRequest) return;

        if (detailsContent) {
            detailsContent.innerHTML = message;

            // Re-apply clickable attribute to freshly rendered tokens if in creation/edit mode
            if (this.creationMode || this.editMode) {
                this.setupTokenClickHandlers(tabId);
            }

            // Trigger token highlighting after synoptic content is loaded
            const tab = this.tabs.get(tabId);
            if (tab && tab.activeSubentryIndex >= 0) {
                this.highlightTokensForEntry(tabId, corresp, tab.activeSubentryIndex);
            }
        }
    }

    async showLocationDetails(loc) {
        if (!this.activeTabId) return;
        await this.showLocationDetailsForTab(this.activeTabId, loc);
    }


    goToCorrespEntry(containerId) {
        if (!containerId) {
            return;
        }
        
        // Find active project tab
        const activeTab = this.tabs.get(this.activeTabId);
        if (!activeTab || activeTab.type !== 'project') {
            // If no active project tab, just highlight the synoptic unit
            this.highlightSynopticUnit(containerId);
            return;
        }
        
        // Find the entry with the matching corresp (ignoring prefix)
        // containerId is like "l_5" (from xml:id) or "5" (from @n on a standalone gap)
        // corresp in entryKeys is like "a:l_5"
        const targetIndex = activeTab.entryKeys.findIndex(corresp => {
            const correspSuffix = corresp.includes(':') ? corresp.split(':')[1] : corresp;
            if (correspSuffix === containerId) return true;
            // Also match against the loc value (for standalone gaps where data-container-id is @n)
            const entries = activeTab.groupedEntries[corresp];
            if (entries && entries.length > 0 && String(entries[0].loc) === containerId) return true;
            return false;
        });
        
        if (targetIndex !== -1) {
            if (targetIndex !== activeTab.currentEntryIndex && !this.confirmLeaveEditMode(activeTab.id)) return;
            activeTab.currentEntryIndex = targetIndex;
            
            // Set to first non-placeholder entry, or -1 if all are placeholders
            const currentCorresp = activeTab.entryKeys[targetIndex];
            const currentEntries = activeTab.groupedEntries[currentCorresp];
            activeTab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(currentEntries);
            
            this.updateApparatusDisplay(activeTab.id);
            
            // Scroll to the apparatus panel if it's not visible
            const apparatusPanel = document.querySelector('.apparatus-panel');
            if (apparatusPanel) {
                apparatusPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        } else {
            this.highlightSynopticUnit(containerId);
        }
    }

    highlightSynopticUnit(containerId) {
        document.querySelectorAll('.synoptic-unit.active').forEach(unit => {
            unit.classList.remove('active');
        });

        // If we have an active tab, look within that tab's content
        let searchContext = document;
        if (this.activeTabId) {
            const tabPanel = document.getElementById(`tab-panel-${this.activeTabId}`);
            if (tabPanel) {
                searchContext = tabPanel;
            }
        }

        // Find and highlight the synoptic unit containing the element with this container ID
        const targetElement = searchContext.querySelector(`[data-container-id="${containerId}"]`);
        if (targetElement) {
            const synopticUnit = targetElement.closest('.synoptic-unit');
            if (synopticUnit) {
                synopticUnit.classList.add('active');
                // Scroll to make sure it's visible
                synopticUnit.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
    }

    // Synoptic map editor methods
    async openSynopticEditor() {
        if (!this.synopticMapFile) {
            alert('No synoptic map available. Please open a project first.');
            return;
        }
        try {
            const response = await this.apiRequest('/synoptic/table', {
                method: 'POST',
                body: JSON.stringify({ file_path: this.synopticMapFile })
            });
            if (response.witnesses && response.rows) {
                this.createTab('synoptic-editor', 'Synoptic Map', null, response);
            } else {
                alert('Could not load synoptic map data.');
            }
        } catch (err) {
            alert('Error loading synoptic map: ' + err.message);
        }
    }

    // Renders one page of rows at a time - large synoptic maps (Iwein has
    // ~11,500 <link> elements) produced 300k+ <input> DOM nodes when rendered
    // in a single table, which was heavy enough to hang/crash the app. The
    // full row set still lives in `data.rows` (in memory, from the one-shot
    // /synoptic/table fetch); only the visible page is materialized as DOM.
    renderSynopticTable(tabId, data) {
        const wrapper = document.getElementById(`synoptic-table-wrapper-${tabId}`);
        if (!wrapper) return;

        if (data.pageSize === undefined) data.pageSize = 200;
        if (data.currentPage === undefined) data.currentPage = 0;

        const { witnesses, rows, pageSize } = data;
        const totalRows = rows.length;
        const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
        data.currentPage = Math.min(Math.max(0, data.currentPage), totalPages - 1);
        const start = data.currentPage * pageSize;
        const end = Math.min(start + pageSize, totalRows);

        let html = '<table class="synoptic-table">';
        // Header
        html += '<thead><tr>';
        html += '<th title="Row ID">n</th>';
        for (const w of witnesses) {
            const label = w.siglum || w.prefix;
            html += `<th title="${w.prefix}">${label}</th>`;
        }
        html += '</tr></thead>';

        // Body - only the current page's rows
        html += '<tbody>';
        for (let rowIdx = start; rowIdx < end; rowIdx++) {
            const row = rows[rowIdx];
            html += `<tr data-row-index="${rowIdx}">`;
            html += `<td><input class="syn-cell syn-n-cell" data-row-index="${rowIdx}" data-col-index="0" value="${row.n || ''}"></td>`;
            witnesses.forEach((w, colIdx) => {
                const val = (row.cells && row.cells[w.prefix]) ? row.cells[w.prefix] : '';
                html += `<td><input class="syn-cell" data-prefix="${w.prefix}" data-row-index="${rowIdx}" data-col-index="${colIdx + 1}" value="${val}"></td>`;
            });
            html += '</tr>';
        }
        html += '</tbody>';
        html += '</table>';

        wrapper.innerHTML = html;
        // Store witnesses for later use (adding rows)
        wrapper.dataset.witnesses = JSON.stringify(witnesses);

        this.updateSynopticPaginationControls(tabId, data);
    }

    updateSynopticPaginationControls(tabId, data) {
        const label = document.getElementById(`synoptic-page-label-${tabId}`);
        const prevBtn = document.getElementById(`synoptic-prev-page-${tabId}`);
        const nextBtn = document.getElementById(`synoptic-next-page-${tabId}`);
        if (!label || !prevBtn || !nextBtn) return;

        const totalRows = data.rows.length;
        const totalPages = Math.max(1, Math.ceil(totalRows / data.pageSize));
        const start = data.currentPage * data.pageSize;
        const end = Math.min(start + data.pageSize, totalRows);

        label.textContent = totalRows === 0
            ? 'No rows'
            : `Rows ${start + 1}-${end} of ${totalRows} (page ${data.currentPage + 1}/${totalPages})`;
        prevBtn.disabled = data.currentPage <= 0;
        nextBtn.disabled = data.currentPage >= totalPages - 1;
    }

    // Writes the currently-rendered page's input values back into data.rows
    // so navigating away (page change, add row, save) doesn't lose edits
    // made on the page that's about to be replaced in the DOM.
    flushSynopticPageEdits(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;
        const wrapper = document.getElementById(`synoptic-table-wrapper-${tabId}`);
        if (!wrapper) return;
        const table = wrapper.querySelector('.synoptic-table');
        if (!table) return;

        table.querySelectorAll('tbody tr').forEach(tr => {
            const rowIdx = parseInt(tr.dataset.rowIndex, 10);
            if (Number.isNaN(rowIdx) || rowIdx >= tab.data.rows.length) return;
            const nInput = tr.querySelector('.syn-n-cell');
            const cells = {};
            tr.querySelectorAll('.syn-cell[data-prefix]').forEach(input => {
                const v = input.value.trim();
                if (v) cells[input.dataset.prefix] = v;
            });
            tab.data.rows[rowIdx] = { n: nInput ? nInput.value.trim() : '', cells };
        });
    }

    goToSynopticPage(tabId, delta) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;
        this.flushSynopticPageEdits(tabId);
        tab.data.currentPage = (tab.data.currentPage || 0) + delta;
        this.renderSynopticTable(tabId, tab.data);
    }

    setupSynopticEditorEvents(tabId) {
        const wrapper = document.getElementById(`synoptic-table-wrapper-${tabId}`);
        const saveBtn = document.getElementById(`save-synoptic-btn-${tabId}`);
        const addRowBtn = document.getElementById(`add-row-btn-${tabId}`);
        const prevPageBtn = document.getElementById(`synoptic-prev-page-${tabId}`);
        const nextPageBtn = document.getElementById(`synoptic-next-page-${tabId}`);

        if (saveBtn) {
            saveBtn.addEventListener('click', () => this.saveSynopticTable(tabId));
        }
        if (addRowBtn) {
            addRowBtn.addEventListener('click', () => this.addSynopticRow(tabId));
        }
        if (prevPageBtn) {
            prevPageBtn.addEventListener('click', () => this.goToSynopticPage(tabId, -1));
        }
        if (nextPageBtn) {
            nextPageBtn.addEventListener('click', () => this.goToSynopticPage(tabId, 1));
        }

        if (!wrapper) return;

        wrapper.addEventListener('keydown', (e) => {
            const input = e.target;
            if (!input.classList.contains('syn-cell')) return;

            const tab = this.tabs.get(tabId);
            const data = tab && tab.data;
            if (!data) return;

            // rowIdx/colIdx are absolute (data-row-index is the index into
            // data.rows, not a position within the currently rendered page).
            const rowIdx = parseInt(input.dataset.rowIndex, 10);
            const colIdx = parseInt(input.dataset.colIndex, 10);
            const table = wrapper.querySelector('.synoptic-table');
            const domRows = table ? Array.from(table.querySelectorAll('tbody tr')) : [];
            const totalCols = domRows[0] ? domRows[0].querySelectorAll('.syn-cell').length : 0;
            const totalRows = data.rows.length;
            const totalPages = Math.max(1, Math.ceil(totalRows / data.pageSize));

            const getCell = (absRow, c) => {
                const tr = domRows.find(r => parseInt(r.dataset.rowIndex, 10) === absRow);
                if (!tr) return null;
                const cells = tr.querySelectorAll('.syn-cell');
                if (c < 0 || c >= cells.length) return null;
                return cells[c];
            };

            // Focuses a cell that isn't on the currently rendered page by
            // flushing edits, switching page, then focusing it post-render.
            const focusAcrossPage = (page, absRow, c) => {
                this.flushSynopticPageEdits(tabId);
                data.currentPage = page;
                this.renderSynopticTable(tabId, data);
                const cell = document.querySelector(
                    `#synoptic-table-wrapper-${tabId} .syn-cell[data-row-index="${absRow}"][data-col-index="${c}"]`);
                if (cell) cell.focus();
            };

            if (e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault();
                const next = getCell(rowIdx, colIdx + 1) || getCell(rowIdx + 1, 0);
                if (next) {
                    next.focus();
                } else if (rowIdx + 1 < totalRows && data.currentPage < totalPages - 1) {
                    focusAcrossPage(data.currentPage + 1, rowIdx + 1, 0);
                } else {
                    this.addSynopticRow(tabId);
                }
            } else if (e.key === 'Tab' && e.shiftKey) {
                e.preventDefault();
                const prev = getCell(rowIdx, colIdx - 1) || getCell(rowIdx - 1, totalCols - 1);
                if (prev) {
                    prev.focus();
                } else if (rowIdx - 1 >= 0 && data.currentPage > 0) {
                    focusAcrossPage(data.currentPage - 1, rowIdx - 1, totalCols - 1);
                }
            } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
                e.preventDefault();
                const below = getCell(rowIdx + 1, colIdx);
                if (below) {
                    below.focus();
                } else if (rowIdx + 1 < totalRows && data.currentPage < totalPages - 1) {
                    focusAcrossPage(data.currentPage + 1, rowIdx + 1, colIdx);
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const above = getCell(rowIdx - 1, colIdx);
                if (above) {
                    above.focus();
                } else if (rowIdx - 1 >= 0 && data.currentPage > 0) {
                    focusAcrossPage(data.currentPage - 1, rowIdx - 1, colIdx);
                }
            } else if (e.key === 'd' && e.ctrlKey) {
                e.preventDefault();
                const above = getCell(rowIdx - 1, colIdx);
                if (above) input.value = above.value;
            } else if (e.key === 's' && e.ctrlKey) {
                e.preventDefault();
                this.saveSynopticTable(tabId);
            } else if (e.key === 'Home') {
                e.preventDefault();
                const first = getCell(rowIdx, 0);
                if (first) first.focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                const last = getCell(rowIdx, totalCols - 1);
                if (last) last.focus();
            }
        });
    }

    async saveSynopticTable(tabId) {
        const tab = this.tabs.get(tabId);
        const statusEl = document.getElementById(`synoptic-editor-status-${tabId}`);
        if (!tab || !tab.data) return;

        // Pull in edits from whichever page is currently on screen before
        // reading data.rows - it's the only page not yet reflected there.
        this.flushSynopticPageEdits(tabId);

        // Keep any row with either an n or at least one witness target. Do
        // NOT require n: new-format synoptic maps (e.g. Iwein's) legitimately
        // omit @n on every <link>, so filtering on it here previously sent
        // an empty row set and wiped out the whole file on save.
        const rows = tab.data.rows
            .map(row => ({ n: (row.n || '').trim(), cells: row.cells || {} }))
            .filter(row => row.n || Object.keys(row.cells).length > 0);

        const filePath = tab.data.file_path;
        if (!filePath) {
            if (statusEl) statusEl.textContent = 'Error: no file path.';
            return;
        }

        if (statusEl) statusEl.textContent = 'Saving…';
        try {
            const result = await this.apiRequest('/synoptic/save-table', {
                method: 'POST',
                body: JSON.stringify({ file_path: filePath, rows })
            });
            if (statusEl) statusEl.textContent = result.message || 'Saved.';
            if (!result.disk_written && result.xml_content) {
                this.downloadFile(result.xml_content, result.filename || 'synoptic_map.xml');
            }
        } catch (err) {
            if (statusEl) statusEl.textContent = 'Error: ' + err.message;
        }
    }

    addSynopticRow(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;

        this.flushSynopticPageEdits(tabId);
        tab.data.rows.push({ n: '', cells: {} });

        // New row goes on the last page - jump there so it's visible.
        const newRowIdx = tab.data.rows.length - 1;
        tab.data.currentPage = Math.floor(newRowIdx / tab.data.pageSize);
        this.renderSynopticTable(tabId, tab.data);

        const input = document.querySelector(
            `#synoptic-table-wrapper-${tabId} .syn-n-cell[data-row-index="${newRowIdx}"]`);
        if (input) input.focus();
    }

    // Entry creation mode methods
    toggleCreationMode(tabId) {
        // Handle button click for both creation and edit modes
        if (!this.editMode && !this.creationMode && this.punctuationEditMode) {
            this.updateStatus('Finish or exit punctuation editing before creating an apparatus entry.', 'error');
            return;
        }
        if (this.editMode) {
            // Currently in edit mode - finish editing
            this.exitEditMode(tabId);
        } else if (this.creationMode) {
            // Currently in creation mode - exit creation mode
            this.exitCreationMode(tabId);
        } else {
            // Not in any mode - enter creation mode
            this.creationMode = true;
            const newVariantBtn = document.getElementById(`new-variant-btn-${tabId}`);
            const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
            
            // Enter creation mode
            newVariantBtn.textContent = 'Finish';
            newVariantBtn.classList.add('active');
            readingGroupSelect.style.display = 'inline-block';

            // Hide the Edit Entry button during creation mode
            const editVariantBtn = document.getElementById(`edit-variant-btn-${tabId}`);
            if (editVariantBtn) {
                editVariantBtn.style.display = 'none';
            }

            // Show the Cancel button during creation mode
            const cancelVariantBtn = document.getElementById(`cancel-variant-btn-${tabId}`);
            if (cancelVariantBtn) {
                cancelVariantBtn.style.display = 'inline-block';
            }
            
            // Reset dropdown to initial state
            this.resetReadingGroupDropdown(tabId);
            
            // Clear navigation highlights when entering creation mode
            this.clearTokenHighlights(tabId);
            
            // Reset selected tokens
            this.selectedTokens = {
                lemma: [],
                'reading-1': []
            };
            this.selectedVerses = {};
            this.currentReadingGroup = 'lemma';
            this.nextReadingGroupIndex = 2;
            this.selectedReadingAna = {};
            this.selectedMainWitness = {};
            this.lemmaIsEmendation = false;
            this.lemmaAllowsNoReadings = false;
            this.lemmaEmendationRequest++;
            this.updateAnaSelectForGroup(tabId, 'lemma');

            // Set up token click handlers and event delegation
            this.setupTokenClickHandlers(tabId);
            this.setupTokenEventDelegation();
            
            // Set up keyboard shortcuts for reading group switching
            this.setupKeyboardShortcuts(tabId);
        }
    }
    
    toggleEditMode(tabId) {
        // Handle button click for edit mode
        if (!this.editMode && !this.creationMode && this.punctuationEditMode) {
            this.updateStatus('Finish or exit punctuation editing before editing an apparatus entry.', 'error');
            return;
        }
        if (this.editMode) {
            // Currently in edit mode - finish editing
            this.exitEditMode(tabId);
        } else if (this.creationMode) {
            // Currently in creation mode - exit creation mode first, then enter edit mode
            this.exitCreationMode(tabId);
            // Get the currently active entry and enter edit mode
            const tab = this.tabs.get(tabId);
            if (tab && tab.entryKeys && tab.currentEntryIndex >= 0) {
                const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
                const currentEntries = tab.groupedEntries[currentCorresp];
                if (currentEntries && tab.activeSubentryIndex >= 0 && tab.activeSubentryIndex < currentEntries.length) {
                    const currentEntry = currentEntries[tab.activeSubentryIndex];
                    if (!currentEntry.is_placeholder && !currentEntry.is_generated) {
                        this.enterEditMode(tabId, currentEntry);
                    }
                }
            }
        } else {
            // Not in any mode - enter edit mode for currently active entry
            const tab = this.tabs.get(tabId);
            if (tab && tab.entryKeys && tab.currentEntryIndex >= 0) {
                const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
                const currentEntries = tab.groupedEntries[currentCorresp];
                if (currentEntries && tab.activeSubentryIndex >= 0 && tab.activeSubentryIndex < currentEntries.length) {
                    const currentEntry = currentEntries[tab.activeSubentryIndex];
                    if (currentEntry.is_generated) {
                        this.createEntryFromGenerated(tabId, currentEntry);
                    } else if (!currentEntry.is_placeholder) {
                        this.enterEditMode(tabId, currentEntry);
                    }
                }
            }
        }
    }
    
    exitCreationMode(tabId) {
        // Persist the new entry before tearing down creation mode. On
        // validation/server failure, stay in creation mode (don't run the
        // cleanup below) so the user can fix the selection and retry.
        if (this.creationHasSelection()) {
            this.saveNewEntryToServer(tabId).then(success => {
                if (success) {
                    this._finishExitCreationMode(tabId);
                }
            });
            return;
        }
        this._finishExitCreationMode(tabId);
    }

    _finishExitCreationMode(tabId) {
        this.creationMode = false;
        const newVariantBtn = document.getElementById(`new-variant-btn-${tabId}`);
        const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);

        newVariantBtn.textContent = 'New Entry';
        newVariantBtn.classList.remove('active');
        readingGroupSelect.style.display = 'none';
        const readingAnaSelect = document.getElementById(`reading-ana-select-${tabId}`);
        if (readingAnaSelect) readingAnaSelect.style.display = 'none';
        const readingMainSelect = document.getElementById(`reading-main-select-${tabId}`);
        if (readingMainSelect) readingMainSelect.style.display = 'none';

        // The Edit Entry button's visibility is recalculated below by
        // updateApparatusDisplay -> updateEditButtonVisibility.

        // Hide the Cancel button again
        const cancelVariantBtn = document.getElementById(`cancel-variant-btn-${tabId}`);
        if (cancelVariantBtn) {
            cancelVariantBtn.style.display = 'none';
        }

        // Clear all selected tokens
        this.clearSelectedTokens(tabId);
        
        // Clear currently editing entry reference
        const tab = this.tabs.get(tabId);
        if (tab) {
            tab.currentlyEditingEntry = null;
        }
        
        // Remove token click handlers for creation mode
        this.removeTokenClickHandlers(tabId);
        
        // Remove keyboard shortcuts
        this.removeKeyboardShortcuts();
        
        // Restore token event delegation for navigation (non-creation mode)
        this.setupTokenEventDelegation();
        
        // Update the apparatus display now that we're exiting creation mode
        this.updateApparatusDisplay(tabId);

        // Only highlight if there's a non-placeholder active subentry
        const activeSubentryIndex = tab.activeSubentryIndex;
        if (activeSubentryIndex >= 0 && tab.apparatusEntries[activeSubentryIndex] && !tab.apparatusEntries[activeSubentryIndex].isPlaceholder) {
            // Highlight the gap element for the current location being viewed
            const currentLoc = this.getCurrentLocation(tab);
            const currentLocId = `l_${currentLoc}`;
            
            // Look for the element within the specific tab context
            const tabPanel = document.getElementById(`panel-${tabId}`);
            if (tabPanel) {
                const targetElement = tabPanel.querySelector(`.tei-gap-synoptic[data-container-id="${currentLocId}"]`);
                if (targetElement) {
                    targetElement.classList.add('has-content');
                }
            }
        }

    }

    cancelEntryMode(tabId) {
        // Discard the in-progress entry without persisting anything to the
        // server - reuses the same cleanup a successful save runs.
        if (this.creationMode) {
            this._finishExitCreationMode(tabId);
        } else if (this.editMode) {
            this._finishExitEditMode(tabId);
        }
    }

    setupTokenClickHandlers(tabId) {
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (!tabPanel) {
            return;
        }
        
        // Simply set cursor pointer - we'll use event delegation instead
        const tokens = tabPanel.querySelectorAll('.syn-token');
        
        tokens.forEach(token => {
            token.style.cursor = 'pointer';
            // Add a data attribute to mark tokens as clickable in creation mode
            token.setAttribute('data-creation-clickable', 'true');
        });
        this.markSiglaSelectable(tabPanel, true);
        this.applyVerseSelections(tabId);
    }
    
    setupTokenEventDelegation() {
        // Remove existing delegation if any
        if (this.delegationHandler) {
            document.removeEventListener('click', this.delegationHandler);
        }
        
        // Create new delegation handler
        this.delegationHandler = (event) => {
            // A click on a witness row's siglum selects that witness's
            // whole verse (creation/edit mode only). The base row's
            // diplomatic-reading toggle button lives in the same cell.
            const witCell = event.target.closest && event.target.closest('.syn-line-wit[data-line-id]');
            if (witCell && (this.creationMode || this.editMode) && !event.target.closest('.syn-diplomatic-toggle')) {
                this.handleVerseClick(this.activeTabId, witCell);
                return;
            }
            // Check if the clicked element is a token
            if (event.target.classList.contains('syn-token')) {
                // Handle creation mode (requires data-creation-clickable attribute)
                if (this.creationMode && event.target.hasAttribute('data-creation-clickable')) {
                    this.handleTokenClick(this.activeTabId, event);
                }
                // Handle edit mode detection (any token click when not in creation/edit mode)
                else if (!this.creationMode && !this.editMode) {
                    this.handleTokenClick(this.activeTabId, event);
                }
                // Handle edit mode (requires data-creation-clickable attribute)
                else if (this.editMode && event.target.hasAttribute('data-creation-clickable')) {
                    this.handleTokenClick(this.activeTabId, event);
                }
            }
        };
        
        // Add the delegation handler
        document.addEventListener('click', this.delegationHandler);
    }
    
    setupApparatusSorting(tabId) {
        const apparatusContent = document.getElementById(`apparatus-content-${tabId}`);
        if (!apparatusContent) return;
        
        const sortableEntries = apparatusContent.querySelectorAll('.classical-subentry[draggable="true"]');
        
        sortableEntries.forEach(entry => {
            // Remove existing listeners to avoid duplicates
            entry.removeEventListener('dragstart', this.handleDragStart);
            entry.removeEventListener('dragend', this.handleDragEnd);
            entry.removeEventListener('dragover', this.handleDragOver);
            entry.removeEventListener('drop', this.handleDrop);
            
            // Add drag event listeners
            entry.addEventListener('dragstart', this.handleDragStart.bind(this));
            entry.addEventListener('dragend', this.handleDragEnd.bind(this));
            entry.addEventListener('dragover', this.handleDragOver.bind(this));
            entry.addEventListener('drop', this.handleDrop.bind(this, tabId));
        });
    }
    
    handleDragStart(e) {
        e.target.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/html', e.target.outerHTML);
        e.dataTransfer.setData('text/plain', e.target.dataset.subentryIndex);
    }
    
    handleDragEnd(e) {
        e.target.classList.remove('dragging');
        
        // Remove drag-over class from all entries
        document.querySelectorAll('.classical-subentry').forEach(entry => {
            entry.classList.remove('drag-over');
        });
    }
    
    handleDragOver(e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        
        // Add visual feedback
        if (e.target.classList.contains('classical-subentry')) {
            e.target.classList.add('drag-over');
        }
    }
    
    handleDrop(tabId, e) {
        e.preventDefault();
        e.target.classList.remove('drag-over');
        
        if (!e.target.classList.contains('classical-subentry')) return;
        
        const draggedIndex = parseInt(e.dataTransfer.getData('text/plain'));
        const targetIndex = parseInt(e.target.dataset.subentryIndex);
        const corresp = e.target.dataset.corresp;
        
        if (draggedIndex === targetIndex) return;

        // Persist the reorder to the server; refreshApparatusEntriesInTab
        // (called on success) already re-renders the display, so no separate
        // update here.
        this.reorderApparatusEntries(tabId, corresp, draggedIndex, targetIndex);
    }

    async reorderApparatusEntries(tabId, corresp, fromIndex, toIndex) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data || !tab.groupedEntries || !tab.groupedEntries[corresp]) return;

        const entries = tab.groupedEntries[corresp].slice();

        // Move the entry from fromIndex to toIndex
        const [movedEntry] = entries.splice(fromIndex, 1);
        entries.splice(toIndex, 0, movedEntry);

        // Generated entries have no <app> (and no id) - leave them out.
        const entry_order = entries.filter(entry => !entry.is_generated).map(entry => entry.id - 1);

        try {
            const response = await this.apiRequest('/apparatus/entry/reorder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    entry_order: entry_order
                })
            });

            if (!response.success) {
                this.showErrorPopup('Reorder Failed', response.error || 'Failed to reorder the entries.');
                return;
            }

            this.refreshApparatusEntriesInTab(tabId, response.apparatus_entries);
        } catch (error) {
            this.showErrorPopup('Reorder Failed', `Error reordering entries: ${error.message}`);
        }
    }

    setupKeyboardShortcuts(tabId) {
        // Create keyboard shortcut handler
        this.keyboardHandler = (event) => {
            // Only handle keyboard shortcuts during creation mode or edit mode
            if (!this.creationMode && !this.editMode) return;
            
            // Only handle number keys 0-9
            if (event.key >= '0' && event.key <= '9') {
                event.preventDefault();
                event.stopPropagation();
                
                const keyNumber = parseInt(event.key);
                this.switchToReadingGroupByNumber(tabId, keyNumber);
            }
        };
        
        // Add keyboard event listener
        document.addEventListener('keydown', this.keyboardHandler);
    }
    
    removeKeyboardShortcuts() {
        if (this.keyboardHandler) {
            document.removeEventListener('keydown', this.keyboardHandler);
            this.keyboardHandler = null;
        }
    }
    
    switchToReadingGroupByNumber(tabId, number) {
        let targetGroup;
        
        if (number === 0) {
            targetGroup = 'lemma';
        } else {
            targetGroup = `reading-${number}`;
        }
        
        // Get available reading groups (groups that have tokens or are the next available)
        const availableGroups = this.getAvailableReadingGroups();
        
        // Check if this is a valid group to switch to
        if (targetGroup === 'lemma' || availableGroups.includes(targetGroup)) {
            this.currentReadingGroup = targetGroup;
            
            // Update the dropdown to reflect the change
            const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
            if (readingGroupSelect) {
                // If this is a new group that doesn't exist in dropdown yet, create it
                if (targetGroup !== 'lemma' && !readingGroupSelect.querySelector(`option[value="${targetGroup}"]`)) {
                    this.createNewReadingGroupOption(tabId, targetGroup);
                }
                
                readingGroupSelect.value = targetGroup;
            }
            this.updateAnaSelectForGroup(tabId, targetGroup);
        }
    }
    
    getAvailableReadingGroups() {
        const availableGroups = [];
        
        // Add all groups that currently have selected tokens
        Object.keys(this.selectedTokens).forEach(group => {
            if (group !== 'lemma' && this.selectedTokens[group] && this.selectedTokens[group].length > 0) {
                availableGroups.push(group);
            }
        });
        
        // Add the next available reading group (one number higher than the highest existing)
        let maxReadingIndex = 0;
        availableGroups.forEach(group => {
            const match = group.match(/reading-(\d+)/);
            if (match) {
                maxReadingIndex = Math.max(maxReadingIndex, parseInt(match[1]));
            }
        });
        
        // Always allow switching to reading-1, or the next number after the highest existing
        const nextGroup = `reading-${Math.max(1, maxReadingIndex + 1)}`;
        if (!availableGroups.includes(nextGroup)) {
            availableGroups.push(nextGroup);
        }
        
        // Also always allow reading-1 if it doesn't exist yet
        if (!availableGroups.includes('reading-1')) {
            availableGroups.push('reading-1');
        }
        
        return availableGroups;
    }
    
    createNewReadingGroupOption(tabId, groupName) {
        const select = document.getElementById(`reading-group-select-${tabId}`);
        if (!select) return;
        
        const match = groupName.match(/reading-(\d+)/);
        if (!match) return;
        
        const readingNumber = parseInt(match[1]);
        
        // Initialize selectedTokens for this new group
        if (!this.selectedTokens[groupName]) {
            this.selectedTokens[groupName] = [];
        }
        
        // Create new option
        const newOption = document.createElement('option');
        newOption.value = groupName;
        newOption.textContent = this.getReadingGroupLabel(groupName);
        
        // Insert in the correct position (before the "new group" option)
        const newGroupOption = select.querySelector('option[value="new-group"]');
        if (newGroupOption) {
            select.insertBefore(newOption, newGroupOption);
        } else {
            select.appendChild(newOption);
        }
        
        // Update the next reading group index if needed
        if (readingNumber >= this.nextReadingGroupIndex) {
            this.nextReadingGroupIndex = readingNumber + 1;
        }
    }
    
    removeTokenClickHandlers(tabId) {
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (!tabPanel) return;
        
        const tokens = tabPanel.querySelectorAll('.syn-token');
        tokens.forEach(token => {
            token.style.cursor = '';
            token.removeAttribute('data-creation-clickable');
        });
        this.markSiglaSelectable(tabPanel, false);
    }
    
    handleTokenClick(tabId, event) {
        if (!this.creationMode && !this.editMode) {
            // Check if this token is part of an existing apparatus entry
            // this.checkTokenForEdit(tabId, event);
            return;
        }
        
        event.stopPropagation();
        const token = event.target;
        const tokenId = token.getAttribute('data-token-id');
        
        if (!tokenId) {
            return;
        }
        
        // Determine which line this token belongs to
        const synLine = token.closest('.syn-line');
        const isMainText = synLine && synLine.classList.contains('main-text');

        // Get witness information to distinguish tokens with same ID from different witnesses
        const witnessInfo = this.getWitnessInfoFromLine(synLine);
        // Selecting words in a row replaces a whole-verse selection there.
        this.removeVerseSelectionForRow(synLine);
        const isPreSpace = token.classList.contains('syn-token-pre');
        const isPostSpace = token.classList.contains('syn-token-post');

        // If clicking on main text (first line), force lemma selection
        const readingGroup = isMainText ? 'lemma' : this.currentReadingGroup;
        const witnessId = witnessInfo ? witnessInfo.witnessId : null;

        // Ctrl/Cmd+click range-fill: if this group already has at least one
        // OTHER word token selected in this same witness row, select every
        // word token between the farthest of those and this click - additive,
        // doesn't touch anything already selected outside that span. Falls
        // through to the normal single-toggle click below when nothing else
        // is selected yet, or when clicking a gap marker (a range needs two
        // well-ordered word endpoints).
        if ((event.ctrlKey || event.metaKey) && !isPreSpace && !isPostSpace && witnessId) {
            const existingInRow = (this.selectedTokens[readingGroup] || []).filter(t =>
                t.witnessInfo && t.witnessInfo.witnessId === witnessId &&
                !t.isPreSpace && !t.isPostSpace &&
                t.tokenId !== tokenId
            );
            if (existingInRow.length > 0) {
                this.fillTokenRangeSelection(readingGroup, witnessInfo, synLine, tokenId, existingInRow);
                if (Object.values(this.selectedReadingAna).includes('hc:TranspositionVariant')) {
                    this.updateTranspositionNumbering(tabId);
                }
                if (readingGroup === 'lemma') this.refreshLemmaEmendation(tabId);
                this.updateMainWitnessSelect(tabId);
                return;
            }
        }

        // Find which group (if any) currently contains this specific token
        // Match on tokenId, witnessId, AND pre/post space type (pre-space and word share the same tokenId)
        let currentGroup = null;
        for (const group of Object.keys(this.selectedTokens)) {
            if (this.selectedTokens[group] && this.selectedTokens[group].some(t =>
                t.tokenId === tokenId &&
                t.witnessInfo && t.witnessInfo.witnessId === witnessId &&
                !!t.isPreSpace === isPreSpace &&
                !!t.isPostSpace === isPostSpace)) {
                currentGroup = group;
                break;
            }
        }

        const sameToken = t =>
            t.tokenId === tokenId &&
            t.witnessInfo && t.witnessInfo.witnessId === witnessId &&
            !!t.isPreSpace === isPreSpace &&
            !!t.isPostSpace === isPostSpace;

        if (currentGroup === readingGroup) {
            // Token is already in target group - remove it (toggle off)
            this.selectedTokens[readingGroup] = this.selectedTokens[readingGroup].filter(t => !sameToken(t));
            token.classList.remove(`selected-${readingGroup}`);
        } else {
            // Remove token from current group (if any)
            if (currentGroup && this.selectedTokens[currentGroup]) {
                this.selectedTokens[currentGroup] = this.selectedTokens[currentGroup].filter(t => !sameToken(t));
                token.classList.remove(`selected-${currentGroup}`);
            }

            // Add token to target group
            if (!this.selectedTokens[readingGroup]) {
                this.selectedTokens[readingGroup] = [];
            }

            this.selectedTokens[readingGroup].push({
                tokenId: tokenId,
                text: token.textContent.trim(),
                witnessInfo: witnessInfo,
                isPreSpace: isPreSpace,
                isPostSpace: isPostSpace,
                position: this.tokenPosition(token)
            });

            token.classList.add(`selected-${readingGroup}`);
        }

        // The lemma changed: re-check whether it is an emended span.
        if (readingGroup === 'lemma' || currentGroup === 'lemma') {
            this.refreshLemmaEmendation(tabId);
        }

        // New-format entries are only persisted once, at Finish, via
        // saveNewEntryToServer; the selection highlighting above already
        // provides live feedback without needing any client-side buffering.

        // Refresh the transposition order-number badges (lemma tokens numbered
        // by document position, each transposition reading group's tokens
        // numbered by click order per witness) whenever the lemma or a
        // transposition-flagged reading group changes.
        if (Object.values(this.selectedReadingAna).includes('hc:TranspositionVariant')) {
            this.updateTranspositionNumbering(tabId);
        }

        this.updateMainWitnessSelect(tabId);

        // Check if event handlers are still attached
        const tokens = document.querySelectorAll('.syn-token');
        let tokensWithHandlers = 0;
        tokens.forEach(token => {
            if (token.style.cursor === 'pointer') {
                tokensWithHandlers++;
            }
        });
    }

    fillTokenRangeSelection(readingGroup, witnessInfo, synLine, clickedTokenId, existingInRow) {
        // Anchor on whichever already-selected token in this row is FARTHEST
        // from the one just clicked, then select every word token between
        // that anchor and the click (inclusive), in document order.
        const synLineContent = synLine.querySelector('.syn-line-content');
        if (!synLineContent) return;

        // Positions come from the row's DOM order, never from the ids.
        const wordElements = Array.from(this.rowWordTokenElements(synLineContent));
        const positionInRow = id => wordElements.findIndex(el => el.getAttribute('data-token-id') === id);
        const clickedKey = positionInRow(clickedTokenId);
        const farthest = existingInRow.reduce((best, t) =>
            Math.abs(positionInRow(t.tokenId) - clickedKey) >
            Math.abs(positionInRow(best.tokenId) - clickedKey) ? t : best
        );

        const farthestKey = positionInRow(farthest.tokenId);
        const startId = clickedKey <= farthestKey ? clickedTokenId : farthest.tokenId;
        const endId = clickedKey <= farthestKey ? farthest.tokenId : clickedTokenId;

        this.collectTokensInDomRange(synLineContent, startId, endId).forEach(tokenElement => {
            const id = tokenElement.getAttribute('data-token-id');

            // Steal this token from whatever group currently holds it (same
            // as a plain click already does), then add it to the target group.
            Object.keys(this.selectedTokens).forEach(group => {
                const before = this.selectedTokens[group].length;
                this.selectedTokens[group] = this.selectedTokens[group].filter(t => !(
                    t.tokenId === id && t.witnessInfo && t.witnessInfo.witnessId === witnessInfo.witnessId &&
                    !t.isPreSpace && !t.isPostSpace
                ));
                if (this.selectedTokens[group].length !== before) {
                    tokenElement.classList.remove(`selected-${group}`);
                }
            });

            if (!this.selectedTokens[readingGroup]) this.selectedTokens[readingGroup] = [];
            this.selectedTokens[readingGroup].push({
                tokenId: id,
                text: tokenElement.textContent.trim(),
                witnessInfo,
                isPreSpace: false,
                isPostSpace: false,
                position: this.tokenPosition(tokenElement)
            });
            tokenElement.classList.add(`selected-${readingGroup}`);
        });
    }

    findWordTokenElement(tokenId, witnessId) {
        // Word tokens only (never a .syn-token-pre/-post gap marker) - gap
        // positions aren't meaningful for transposition pairing.
        const tokenElements = document.querySelectorAll(`[data-token-id="${tokenId}"]`);
        for (const tokenElement of tokenElements) {
            if (tokenElement.classList.contains('syn-token-pre') || tokenElement.classList.contains('syn-token-post')) {
                continue;
            }
            const synLine = tokenElement.closest('.syn-line');
            const witnessInfo = this.getWitnessInfoFromLine(synLine);
            if (witnessInfo && witnessInfo.witnessId === witnessId) {
                return tokenElement;
            }
        }
        return null;
    }

    setTranspositionNumber(tokenData, index) {
        const el = this.findWordTokenElement(tokenData.tokenId, tokenData.witnessInfo.witnessId);
        if (!el) return;
        el.classList.add('transposition-numbered');
        el.setAttribute('data-transposition-index', index);
    }

    updateTranspositionNumbering(tabId) {
        // Lemma tokens are selected normally (no special click handling) and
        // numbered by their DOCUMENT position (order-independent - the lemma
        // selection doesn't encode correspondence order on its own). Each
        // transposition-flagged reading group's tokens are numbered by CLICK
        // order instead, separately per witness, so witness token #N is
        // understood to correspond to lemma token #N (see
        // buildTranspositionSavePayload, which pairs them by that index).
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (!tabPanel) return;

        tabPanel.querySelectorAll('.transposition-numbered').forEach(el => {
            el.classList.remove('transposition-numbered');
            el.removeAttribute('data-transposition-index');
        });

        const transpositionGroups = Object.keys(this.selectedReadingAna).filter(
            group => this.selectedReadingAna[group] === 'hc:TranspositionVariant'
        );
        if (transpositionGroups.length === 0) return; // nothing in transposition mode - leave everything cleared

        // Number the lemma as soon as any group is in transposition mode,
        // even before the first reading token is clicked - it's already
        // selected via the normal lemma selection by this point.
        const lemmaTokens = this.selectedTokens.lemma || [];
        const sortedLemma = [...lemmaTokens].sort((a, b) => this.positionOf(a) - this.positionOf(b));
        sortedLemma.forEach((tokenData, index) => {
            this.setTranspositionNumber(tokenData, index + 1);
        });

        transpositionGroups.forEach(group => {
            const tokens = this.selectedTokens[group] || [];
            const countByWitness = {};
            tokens.forEach(tokenData => {
                const witId = tokenData.witnessInfo.witnessId;
                countByWitness[witId] = (countByWitness[witId] || 0) + 1;
                this.setTranspositionNumber(tokenData, countByWitness[witId]);
            });
        });
    }

    // checkTokenForEdit(tabId, event) {
    //     console.log('DEBUG: checkTokenForEdit called');
    //     event.stopPropagation();
    //     const token = event.target;
    //     const tokenId = token.getAttribute('data-token-id');
        
    //     console.log('DEBUG: Clicked token:', token, 'tokenId:', tokenId);
        
    //     if (!tokenId) {
    //         console.log('DEBUG: No tokenId found');
    //         return;
    //     }
        
    //     // Get witness information for this token
    //     const synLine = token.closest('.syn-line');
    //     const witnessInfo = this.getWitnessInfoFromLine(synLine);
    //     if (!witnessInfo) {
    //         return;
    //     }
        
    //     // Create the token reference that would be used in apparatus entries
    //     const tokenRef = `${witnessInfo.prefix}:${tokenId}`;
        
    //     // Find apparatus entry that contains this token
    //     const tab = this.tabs.get(tabId);
    //     if (!tab || !tab.apparatusEntries) {
    //         return;
    //     }
        
    //     const entryToEdit = this.findApparatusEntryForToken(tab, tokenRef, witnessInfo.witnessId);
        
    //     if (entryToEdit) {
    //         // Navigate to this entry (make it the active entry)
    //         this.navigateToApparatusEntry(tabId, entryToEdit);
    //     }
    // }
    
    navigateToApparatusEntry(tabId, entry) {
        const tab = this.tabs.get(tabId);
        if (!tab || !entry) return;
        
        // Find the corresp (location) for this entry
        const targetCorresp = entry.corresp;
        if (!targetCorresp) return;
        
        // Find the index of this corresp in the entry keys
        const targetIndex = tab.entryKeys.indexOf(targetCorresp);
        if (targetIndex === -1) return;
        
        // Navigate to this location
        tab.currentEntryIndex = targetIndex;
        
        // Find the index of this specific entry within the grouped entries
        const entriesAtLocation = tab.groupedEntries[targetCorresp];
        if (entriesAtLocation) {
            const subentryIndex = entriesAtLocation.indexOf(entry);
            if (subentryIndex !== -1) {
                tab.activeSubentryIndex = subentryIndex;
            } else {
                // Fallback to first non-placeholder entry
                tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(entriesAtLocation);
            }
        }
        
        // Update the display
        this.updateApparatusDisplay(tabId);
        
    }
    
    // findApparatusEntryForToken(tab, tokenRef, witnessId) {
    //     // Check all apparatus entries to see if any contain this token reference
    //     for (const entry of tab.apparatusEntries) {
    //         // Check lemma
    //         if (entry.lemma && entry.lemma.attributes && entry.lemma.attributes.corresp) {
    //             const lemmaCorresp = entry.lemma.attributes.corresp;
    //             if (lemmaCorresp.includes(tokenRef)) {
    //                 return entry;
    //             }
    //         }
            
    //         // Check readings
    //         if (entry.readings) {
    //             for (const reading of entry.readings) {
    //                 if (reading.attributes && reading.attributes.corresp) {
    //                     const readingCorresp = reading.attributes.corresp;
    //                     const readingWit = reading.attributes.wit;
                        
    //                     // Check if this token is in this reading and this witness is included
    //                     if (readingCorresp.includes(tokenRef) && readingWit && readingWit.includes(`#${witnessId}`)) {
    //                         return entry;
    //                     }
    //                 }
    //             }
    //         }
    //     }
        
    //     return null;
    // }
    
    enterEditMode(tabId, entry) {
        // Transposition entries (<link> pairs, no @target) and explicit-<lem>-
        // override entries stay read-only for now - editing them needs a
        // fundamentally different authoring UI that hasn't been built.
        if (entry.readings && entry.readings.some(r => r.links)) {
            this.showErrorPopup('Cannot Edit', 'Transposition entries cannot be edited here yet.');
            return;
        }
        if (entry.lemma_is_explicit) {
            this.showErrorPopup('Cannot Edit', 'Entries with an explicit adopted-reading override cannot be edited here yet.');
            return;
        }

        // Set edit mode flag and store the entry being edited
        this.editMode = true;
        this.editingEntry = entry;
        this.creationMode = false; // Not creation mode, but edit mode
        
        const newVariantBtn = document.getElementById(`new-variant-btn-${tabId}`);
        const editVariantBtn = document.getElementById(`edit-variant-btn-${tabId}`);
        const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
        
        // Change the Edit Entry button to show Finish
        if (editVariantBtn) {
            editVariantBtn.textContent = 'Finish';
            editVariantBtn.classList.add('active');
        }
        
        // Hide the New App button during edit mode
        if (newVariantBtn) {
            newVariantBtn.style.display = 'none';
        }

        // Show the Cancel button during edit mode
        const cancelVariantBtn = document.getElementById(`cancel-variant-btn-${tabId}`);
        if (cancelVariantBtn) {
            cancelVariantBtn.style.display = 'inline-block';
        }

        if (readingGroupSelect) {
            readingGroupSelect.style.display = 'inline-block';
        }

        // Clear all existing token selections and navigation highlights
        this.clearSelectedTokens(tabId);
        this.clearTokenHighlights(tabId);
        
        // Reset and populate selectedTokens based on the entry
        this.populateSelectedTokensFromEntry(tabId, entry);
        
        // Set up token click handlers and keyboard shortcuts  
        this.setupTokenClickHandlersForEdit(tabId);
        this.setupKeyboardShortcuts(tabId);
        
    }
    
    populateSelectedTokensFromEntry(tabId, entry) {

        // Reset selectedTokens
        this.selectedTokens = {
            lemma: [],
            'reading-1': []
        };
        this.selectedVerses = {};
        this.nextReadingGroupIndex = 2;
        this.selectedReadingAna = {};
        this.selectedMainWitness = {};
        // Known from the entry itself - set it right away so the select shows
        // the loaded markers without waiting for refreshLemmaEmendation.
        this.lemmaIsEmendation = this.hasBaseReading(entry) && !entry.is_verse_entry;
        this.lemmaAllowsNoReadings = this.allowsNoReadings(entry) && !entry.is_verse_entry;
        this.lemmaEmendationRequest++;

        if (entry.is_verse_entry) {
            this.populateSelectedVersesFromEntry(tabId, entry);
            return;
        }

        // Parse lemma tokens
        if (entry.lemma && entry.lemma.attributes && entry.lemma.attributes.corresp) {
            const lemmaCorresp = entry.lemma.attributes.corresp;
            const lemmaTokens = this.parseTokensFromCorresp(tabId, lemmaCorresp);
            this.selectedTokens.lemma = lemmaTokens;
        }

        // Parse reading tokens
        if (entry.readings) {
            entry.readings.forEach((reading, index) => {
                if (reading.attributes && reading.attributes.corresp) {
                    const readingGroup = `reading-${index + 1}`;

                    // Ensure the reading group exists in selectedTokens
                    if (!this.selectedTokens[readingGroup]) {
                        this.selectedTokens[readingGroup] = [];
                    }

                    const readingTokens = this.parseTokensFromCorresp(tabId, reading.attributes.corresp);
                    this.selectedTokens[readingGroup] = readingTokens;
                    if (reading.main_wit) this.selectedMainWitness[readingGroup] = reading.main_wit;

                    // New-format only: seed this reading group's variant-type
                    // select from its @ana (no marker -> auto).
                    const anaTokens = this.anaTokens(reading);
                    if (anaTokens.includes('hc:TranspositionVariant')) {
                        this.selectedReadingAna[readingGroup] = 'hc:TranspositionVariant';
                    } else if (anaTokens.includes('hc:BaseTextSupportingVariant')) {
                        this.selectedReadingAna[readingGroup] = 'hc:BaseTextSupportingVariant';
                    } else if (anaTokens.includes('hc:CorrectionVariant')) {
                        this.selectedReadingAna[readingGroup] = 'hc:CorrectionVariant';
                    }

                    // Update next reading group index
                    this.nextReadingGroupIndex = Math.max(this.nextReadingGroupIndex, index + 2);
                }
            });
        }
        
        // Add visual selection to tokens
        this.applyTokenSelections(tabId);
        
        // Reset dropdown to lemma
        this.currentReadingGroup = 'lemma';
        this.resetReadingGroupDropdownForEdit(tabId);
        this.updateAnaSelectForGroup(tabId, 'lemma');
    }
    
    parseTokensFromCorresp(tabId, corresp) {
        const tokens = [];
        const root = document.getElementById(`apparatus-details-content-${tabId}`) || document;
        const tokenRefs = this.splitCorrespParts(corresp);

        tokenRefs.forEach(ref => {
            if (!ref.includes(':')) return;
            const colonIndex = ref.indexOf(':');
            const prefix = ref.substring(0, colonIndex);
            const tokenSpec = ref.substring(colonIndex + 1);

            const spec = this.parseTokenSpec(tokenSpec);

            if (spec.type === 'range') {
                tokens.push(...this.expandTokenRange(root, prefix, spec.start, spec.end));
                return;
            }

            const tokenId = spec.id;
            const isPreSpace = spec.type === 'left';
            const isPostSpace = spec.type === 'right';

            const tokenElements = root.querySelectorAll(`[data-token-id="${tokenId}"]`);

            tokenElements.forEach(tokenElement => {
                // Match the correct span type
                const elIsPreSpace = tokenElement.classList.contains('syn-token-pre');
                const elIsPostSpace = tokenElement.classList.contains('syn-token-post');
                if (elIsPreSpace !== isPreSpace || elIsPostSpace !== isPostSpace) return;

                const synLine = tokenElement.closest('.syn-line');
                const witnessInfo = this.getWitnessInfoFromLine(synLine);

                if (witnessInfo && witnessInfo.prefix === prefix) {
                    tokens.push({
                        tokenId: tokenId,
                        text: tokenElement.textContent.trim(),
                        witnessInfo: witnessInfo,
                        isPreSpace: isPreSpace,
                        isPostSpace: isPostSpace,
                        position: this.tokenPosition(tokenElement)
                    });
                }
            });
        });

        return tokens;
    }

    expandTokenRange(root, prefix, startId, endId) {
        // Ranges only ever cover 2+ consecutive word tokens (never gap
        // markers) - mirrors the walk in addHasApparatusClassToTokenRange,
        // but builds selectable token records instead of toggling a class.
        const witElement = root.querySelector(`.syn-line-wit[data-line-id^="${prefix}:"]`);
        if (!witElement) return [];
        const synLine = witElement.closest('.syn-line');
        const synLineContent = synLine ? synLine.querySelector('.syn-line-content') : null;
        if (!synLineContent) return [];

        const witnessInfo = this.getWitnessInfoFromLine(synLine);
        if (!witnessInfo) return [];

        return this.collectTokensInDomRange(synLineContent, startId, endId).map(tokenElement => ({
            tokenId: tokenElement.getAttribute('data-token-id'),
            text: tokenElement.textContent.trim(),
            witnessInfo: witnessInfo,
            isPreSpace: false,
            isPostSpace: false,
            position: this.tokenPosition(tokenElement)
        }));
    }

    collectTokensInDomRange(container, startTokenId, endTokenId) {
        // Walks a witness row's word tokens in document order, collecting
        // every one from startTokenId to endTokenId inclusive. Shared by
        // expandTokenRange (parsing a saved corresp range()) and the
        // Ctrl/Cmd+click range-fill (extending a live selection to the
        // farthest already-selected token).
        const allTokens = container.querySelectorAll('.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id]');
        const result = [];
        let inRange = false;
        let foundStart = false;
        for (const el of allTokens) {
            const id = el.getAttribute('data-token-id');
            if (id === startTokenId) {
                inRange = true;
                foundStart = true;
            }
            if (inRange) result.push(el);
            if (id === endTokenId && foundStart) break;
        }
        return result;
    }

    applyTokenSelections(tabId) {
        Object.keys(this.selectedTokens).forEach(group => {
            this.selectedTokens[group].forEach(tokenData => {
                const tokenElements = document.querySelectorAll(`[data-token-id="${tokenData.tokenId}"]`);

                tokenElements.forEach(tokenElement => {
                    // Only apply to the matching span type (pre-space, post-space, or word)
                    const elIsPreSpace = tokenElement.classList.contains('syn-token-pre');
                    const elIsPostSpace = tokenElement.classList.contains('syn-token-post');
                    if (!!elIsPreSpace !== !!tokenData.isPreSpace || !!elIsPostSpace !== !!tokenData.isPostSpace) return;

                    const synLine = tokenElement.closest('.syn-line');
                    const witnessInfo = this.getWitnessInfoFromLine(synLine);

                    if (witnessInfo && witnessInfo.witnessId === tokenData.witnessInfo.witnessId) {
                        tokenElement.classList.add(`selected-${group}`);
                    }
                });
            });
        });
    }
    
    setupTokenClickHandlersForEdit(tabId) {
        // Similar to setupTokenClickHandlers but for edit mode
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (!tabPanel) return;
        
        const tokens = tabPanel.querySelectorAll('.syn-token');
        tokens.forEach(token => {
            token.style.cursor = 'pointer';
            token.setAttribute('data-creation-clickable', 'true');
        });
        this.markSiglaSelectable(tabPanel, true);
        this.applyVerseSelections(tabId);
        
        // Set up event delegation if not already done
        if (!this.delegationHandler) {
            this.setupTokenEventDelegation();
        }
    }
    
    resetReadingGroupDropdownForEdit(tabId) {
        const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
        if (!readingGroupSelect) return;
        
        // Clear existing options except lemma
        readingGroupSelect.innerHTML = `<option value="lemma">${this.getReadingGroupLabel('lemma')}</option>`;

        // Add options for existing reading groups
        Object.keys(this.selectedTokens).forEach(group => {
            if (group !== 'lemma') {
                const match = group.match(/reading-(\d+)/);
                if (match) {
                    const option = document.createElement('option');
                    option.value = group;
                    option.textContent = this.getReadingGroupLabel(group);
                    readingGroupSelect.appendChild(option);
                }
            }
        });
        
        // Add "new group" option
        const newGroupOption = document.createElement('option');
        newGroupOption.value = 'new-group';
        newGroupOption.textContent = '+ New Reading';
        readingGroupSelect.appendChild(newGroupOption);
        
        // Set to lemma
        readingGroupSelect.value = 'lemma';
    }
    
    exitEditMode(tabId) {
        // Persist the edit before tearing down edit mode. On validation/server
        // failure, stay in edit mode so the user can fix the selection and retry.
        this.saveEditedEntryToServer(tabId).then(success => {
            if (success) {
                this._finishExitEditMode(tabId);
            }
        });
    }

    _finishExitEditMode(tabId) {
        // Clean up edit mode
        this.editMode = false;
        this.editingEntry = null;
        
        const newVariantBtn = document.getElementById(`new-variant-btn-${tabId}`);
        const editVariantBtn = document.getElementById(`edit-variant-btn-${tabId}`);
        const readingGroupSelect = document.getElementById(`reading-group-select-${tabId}`);
        
        // Restore the New Entry button
        if (newVariantBtn) {
            newVariantBtn.textContent = 'New Entry';
            newVariantBtn.classList.remove('active');
            newVariantBtn.style.backgroundColor = '';
            newVariantBtn.style.display = ''; // Show it again
        }
        
        // Restore the Edit Entry button
        if (editVariantBtn) {
            editVariantBtn.textContent = 'Edit Entry';
            editVariantBtn.classList.remove('active');
        }

        // Hide the Cancel button again
        const cancelVariantBtn = document.getElementById(`cancel-variant-btn-${tabId}`);
        if (cancelVariantBtn) {
            cancelVariantBtn.style.display = 'none';
        }

        if (readingGroupSelect) {
            readingGroupSelect.style.display = 'none';
        }
        const readingAnaSelect = document.getElementById(`reading-ana-select-${tabId}`);
        if (readingAnaSelect) readingAnaSelect.style.display = 'none';
        const readingMainSelect = document.getElementById(`reading-main-select-${tabId}`);
        if (readingMainSelect) readingMainSelect.style.display = 'none';
        
        // Clear all selected tokens
        this.clearSelectedTokens(tabId);
        
        // Remove token click handlers for edit mode
        this.removeTokenClickHandlers(tabId);
        this.removeKeyboardShortcuts();
        
        // Restore token event delegation for navigation (non-edit mode)
        this.setupTokenEventDelegation();
        
        // Update the apparatus display
        this.updateApparatusDisplay(tabId);
    }
    
    getWitnessInfoFromLine(synLine) {
        if (!synLine) return null;
        
        const witElement = synLine.querySelector('.syn-line-wit');
        if (!witElement) return null;
        
        const lineId = witElement.getAttribute('data-line-id');
        if (!lineId) return null;
        
        // Extract witness prefix from line-id (e.g., "a:123" -> "a")
        const prefix = lineId.includes(':') ? lineId.split(':')[0] : lineId;
        
        // Find corresponding witness from mapping
        for (const [witnessId, mappingInfo] of Object.entries(this.witnessMapping || {})) {
            if (mappingInfo.synoptic_prefix === prefix) {
                return {
                    witnessId: witnessId,
                    siglum: mappingInfo.siglum || witnessId,
                    prefix: prefix
                };
            }
        }
        
        return { witnessId: prefix, siglum: prefix, prefix: prefix };
    }
    
    resetReadingGroupDropdown(tabId) {
        const select = document.getElementById(`reading-group-select-${tabId}`);
        if (!select) return;
        
        // Clear all options
        select.innerHTML = '';
        
        // Add default options
        const options = [
            { value: 'lemma', text: this.getReadingGroupLabel('lemma') },
            { value: 'reading-1', text: this.getReadingGroupLabel('reading-1') },
            { value: 'new-group', text: '+ New reading group' }
        ];
        
        options.forEach(optionData => {
            const option = document.createElement('option');
            option.value = optionData.value;
            option.textContent = optionData.text;
            select.appendChild(option);
        });
        
        // Select lemma as default
        select.value = 'lemma';
    }
    
    // --- Whole-verse selection ---------------------------------------------

    rowsForLineToken(lineToken) {
        // The .syn-line row(s) whose siglum carries this synoptic token. An
        // absent verse ("h3:right(l_4)") can be the token of several
        // locations; only the rendered one is found.
        if (!lineToken || !lineToken.includes(':')) return [];
        const selector = `.syn-line-wit[data-line-id="${CSS.escape(lineToken)}"]`;
        return Array.from(document.querySelectorAll(selector)).map(el => el.closest('.syn-line')).filter(Boolean);
    }

    markSiglaSelectable(tabPanel, selectable) {
        tabPanel.querySelectorAll('.syn-line-wit[data-line-id]').forEach(cell => {
            cell.classList.toggle('syn-line-wit-selectable', selectable);
            if (selectable) {
                cell.setAttribute('title', 'Click to select the whole verse');
            } else {
                cell.removeAttribute('title');
            }
        });
    }

    clearVerseClasses(root, prefix) {
        root.querySelectorAll(`.syn-line.${prefix}`).forEach(row => {
            const classes = Array.from(row.classList).filter(cls => cls === prefix || cls.startsWith(`${prefix}-`));
            row.classList.remove(...classes);
        });
    }

    applyVerseSelections(tabId) {
        this.updateMainWitnessSelect(tabId);
        const root = document.getElementById(`panel-${tabId}`) || document;
        this.clearVerseClasses(root, 'verse-selected');
        Object.entries(this.selectedVerses).forEach(([group, verses]) => {
            (verses || []).forEach(verse => {
                this.rowsForLineToken(verse.lineToken).forEach(row => {
                    row.classList.add('verse-selected', `verse-selected-${group}`);
                });
            });
        });
    }

    removeVerseSelectionForRow(synLine) {
        const cell = synLine && synLine.querySelector('.syn-line-wit[data-line-id]');
        const lineToken = cell && cell.getAttribute('data-line-id');
        if (!lineToken) return;
        let removed = false;
        Object.keys(this.selectedVerses).forEach(group => {
            const before = this.selectedVerses[group].length;
            this.selectedVerses[group] = this.selectedVerses[group].filter(v => v.lineToken !== lineToken);
            removed = removed || this.selectedVerses[group].length !== before;
        });
        if (removed) {
            synLine.classList.remove(...Array.from(synLine.classList).filter(cls => cls.startsWith('verse-selected')));
        }
    }

    handleVerseClick(tabId, witCell) {
        const synLine = witCell.closest('.syn-line');
        const witnessInfo = this.getWitnessInfoFromLine(synLine);
        const lineToken = witCell.getAttribute('data-line-id');
        if (!witnessInfo || !lineToken) return;

        const isBase = witnessInfo.prefix === this.leithsPrefix;
        const group = isBase ? 'lemma' : this.currentReadingGroup;
        if (!isBase && group === 'lemma') {
            this.updateStatus('Choose a reading in the dropdown before selecting another witness\'s verse.', 'error');
            return;
        }

        const alreadyInGroup = (this.selectedVerses[group] || []).some(v => v.lineToken === lineToken);
        // Remove the verse from whatever group holds it...
        Object.keys(this.selectedVerses).forEach(g => {
            this.selectedVerses[g] = this.selectedVerses[g].filter(v => v.lineToken !== lineToken);
        });
        if (!alreadyInGroup) {
            // ...and the row's word selections: a row is either words or the whole verse.
            Object.keys(this.selectedTokens).forEach(g => {
                this.selectedTokens[g] = (this.selectedTokens[g] || []).filter(t => {
                    const inRow = t.witnessInfo && t.witnessInfo.witnessId === witnessInfo.witnessId;
                    if (inRow) {
                        synLine.querySelectorAll(`[data-token-id="${CSS.escape(t.tokenId)}"]`)
                            .forEach(el => el.classList.remove(`selected-${g}`));
                    }
                    return !inRow;
                });
            });
            if (!this.selectedVerses[group]) this.selectedVerses[group] = [];
            this.selectedVerses[group].push({ witnessId: witnessInfo.witnessId, prefix: witnessInfo.prefix, lineToken });
        }
        this.applyVerseSelections(tabId);
        // A base-row verse click clears the lemma's word tokens.
        if (isBase) this.refreshLemmaEmendation(tabId);
    }

    populateSelectedVersesFromEntry(tabId, entry) {
        // Rebuild verse selections from an entry's corresp values: verse
        // spans arrive expanded to one "prefix:l_…" per verse, absent verses
        // as the synoptic token itself - exactly the rows' data-line-ids.
        const versesFrom = corresp => this.splitCorrespParts(corresp || '')
            .filter(part => part.includes(':'))
            .map(part => {
                const prefix = part.split(':')[0];
                const witnessId = Object.keys(this.witnessMapping || {})
                    .find(id => this.witnessMapping[id].synoptic_prefix === prefix) || prefix;
                return { witnessId, prefix, lineToken: part };
            });

        this.selectedVerses = { lemma: versesFrom(entry.lemma?.attributes?.corresp) };
        (entry.readings || []).forEach((reading, index) => {
            const group = `reading-${index + 1}`;
            this.selectedTokens[group] = this.selectedTokens[group] || [];
            this.selectedVerses[group] = versesFrom(reading.attributes?.corresp);
            if (reading.main_wit) this.selectedMainWitness[group] = reading.main_wit;
            this.nextReadingGroupIndex = Math.max(this.nextReadingGroupIndex, index + 2);
        });
        this.applyVerseSelections(tabId);

        this.currentReadingGroup = 'lemma';
        this.resetReadingGroupDropdownForEdit(tabId);
        this.updateAnaSelectForGroup(tabId, 'lemma');
    }

    buildVerseSavePayload() {
        // Whole-verse entry: the lemma is the base text's verse(s), each
        // reading the verse(s) of other witnesses. The backend collapses
        // consecutive verses into range() and sets the variant type from the
        // shape (base lacks the verse -> Addition, reading lacks it ->
        // Omission, else Substitution).
        const tokenGroup = Object.keys(this.selectedTokens).find(
            group => this.selectedTokens[group] && this.selectedTokens[group].length > 0);
        if (tokenGroup) {
            return { error: 'An entry can select either whole verses (siglum) or words, not both. Clear the word selection first.' };
        }
        const lemmaVerses = this.selectedVerses.lemma || [];
        if (lemmaVerses.length === 0) {
            return { error: 'Select the base text verse (click its siglum) before saving.' };
        }
        const readings = [];
        Object.keys(this.selectedVerses).forEach(group => {
            if (group === 'lemma') return;
            const verses = this.selectedVerses[group] || [];
            if (verses.length === 0) return;
            const wit = this.mainFirst([...new Set(verses.map(v => v.witnessId))], this.mainWitnessOf(group));
            const ptrs = [...new Set(wit.flatMap(id => verses.filter(v => v.witnessId === id).map(v => v.lineToken)))];
            readings.push({ wit, ana: 'hc:SubstitutionVariant', ptrs });
        });
        if (readings.length === 0) {
            return { error: 'Select at least one other witness\'s verse (click its siglum).' };
        }
        const targetVerses = [...new Set(lemmaVerses.map(v => v.lineToken))];
        return { target: targetVerses[0], verse_entry: true, target_verses: targetVerses, readings };
    }

    createEntryFromGenerated(tabId, entry) {
        // Turn a generated entry (an emendation no <app> records yet) into a
        // real one: start creation mode with the emended span already
        // selected as the lemma, and continue with the first reading group,
        // so the editor only has to pick the other witnesses' readings.
        // The backend lifts the selection back to the emendation container
        // (e.g. surplus_1/choice_1).
        this.toggleCreationMode(tabId);
        if (!this.creationMode) return;

        if (entry.is_verse_entry) {
            // A verse suggested from the synoptic map: preselect the lemma
            // verse(s) and every reading, so one save confirms it.
            this.populateSelectedVersesFromEntry(tabId, entry);
            this.updateStatus('Verse entry preselected from the synoptic map - check the readings and click "Finish" to save it.');
            return;
        }

        const corresp = entry.lemma?.attributes?.corresp;
        if (corresp) {
            this.selectedTokens.lemma = this.parseTokensFromCorresp(tabId, corresp);
            this.applyTokenSelections(tabId);
            this.lemmaIsEmendation = this.hasBaseReading(entry);
            this.lemmaAllowsNoReadings = this.allowsNoReadings(entry);
        }

        const select = document.getElementById(`reading-group-select-${tabId}`);
        if (select) select.value = 'reading-1';
        this.handleReadingGroupChange(tabId, 'reading-1');
        this.updateStatus(this.allowsNoReadings(entry)
            ? 'Lemma preselected - select readings of other witnesses, or click "Finish" to save it as it is.'
            : 'Lemma preselected from the emendation - now select the readings of the other witnesses.');
    }

    handleReadingGroupChange(tabId, value) {
        
        if (value === 'new-group') {
            // Create new reading group
            const newGroupName = `reading-${this.nextReadingGroupIndex}`;
            this.selectedTokens[newGroupName] = [];
            this.nextReadingGroupIndex++;
            
            // Update dropdown
            const select = document.getElementById(`reading-group-select-${tabId}`);
            const newOption = document.createElement('option');
            newOption.value = newGroupName;
            newOption.textContent = this.getReadingGroupLabel(newGroupName);
            select.insertBefore(newOption, select.lastElementChild);
            
            // Select the new group
            select.value = newGroupName;
            this.currentReadingGroup = newGroupName;
        } else {
            this.currentReadingGroup = value;
        }
        this.updateAnaSelectForGroup(tabId, this.currentReadingGroup);
    }
    
    clearSelectedTokens(tabId) {
        const tabPanel = document.getElementById(`panel-${tabId}`);
        if (!tabPanel) return;

        // Remove all selection classes
        Object.keys(this.selectedTokens).forEach(group => {
            tabPanel.querySelectorAll(`.selected-${group}`).forEach(token => {
                token.classList.remove(`selected-${group}`);
            });
        });

        // Clear any leftover transposition order-number badges
        tabPanel.querySelectorAll('.transposition-numbered').forEach(token => {
            token.classList.remove('transposition-numbered');
            token.removeAttribute('data-transposition-index');
        });

        this.clearVerseClasses(tabPanel, 'verse-selected');
    }
    
    getCurrentLocation(tab) {
        if (tab.entryKeys && tab.entryKeys.length > 0 && typeof tab.currentEntryIndex === 'number') {
            const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
            const entries = tab.groupedEntries[currentCorresp];
            if (entries && entries.length > 0) {
                return entries[0].loc;
            }
        }
        return '1'; // Default location
    }
    

    rowWordTokenElements(container) {
        // A witness row's word tokens (no gap markers), in document order -
        // the same set collectTokensInDomRange walks.
        return container.querySelectorAll('.syn-token:not(.syn-token-pre):not(.syn-token-post)[data-token-id]');
    }

    tokenPosition(tokenElement) {
        // Word order comes from where a token sits in its witness row, never
        // from its id: ids may be arbitrary strings ("w_epilog_15_5",
        // "w_head_2_1_5", ...) in no particular order. Gap markers
        // (pre/post) share their word's data-token-id and get that word's
        // position.
        if (!tokenElement) return -1;
        const container = tokenElement.closest('.syn-line-content');
        if (!container) return -1;
        const id = tokenElement.getAttribute('data-token-id');
        const words = this.rowWordTokenElements(container);
        for (let i = 0; i < words.length; i++) {
            if (words[i].getAttribute('data-token-id') === id) return i;
        }
        return -1;
    }

    positionOf(tokenData) {
        if (typeof tokenData.position === 'number' && tokenData.position >= 0) {
            return tokenData.position;
        }
        // Fallback for a record created without a position: look its word
        // span up in its own witness row.
        const prefix = tokenData.witnessInfo && tokenData.witnessInfo.prefix;
        const wit = prefix ? document.querySelector(`.syn-line-wit[data-line-id^="${prefix}:"]`) : null;
        const synLine = wit ? wit.closest('.syn-line') : null;
        const container = synLine ? synLine.querySelector('.syn-line-content') : null;
        if (!container) return -1;
        const words = Array.from(this.rowWordTokenElements(container));
        return words.findIndex(el => el.getAttribute('data-token-id') === tokenData.tokenId);
    }

    buildCorrespPartsForTokens(prefix, tokens) {
        // Returns the individual "prefix:spec" address parts as an array (not
        // joined into a string) - a range() part contains an internal ", "
        // separator, so callers that need to count/enumerate distinct
        // addresses must use this instead of joining the parts and splitting
        // on whitespace (that would wrongly split one range() into two parts).
        const wordTokens = tokens.filter(t => !t.isPreSpace && !t.isPostSpace);
        const prePostParts = tokens
            .filter(t => t.isPreSpace || t.isPostSpace)
            .map(t => t.isPreSpace ? `${prefix}:left(${t.tokenId})` : `${prefix}:right(${t.tokenId})`);

        return [...prePostParts, ...this.buildWordRangeParts(prefix, wordTokens)];
    }

    buildWordRangeParts(prefix, wordTokens) {
        // Word tokens can be clicked in any order and needn't be adjacent -
        // collapsing them all into one min-to-max range() would silently
        // absorb unselected words sitting between two disjoint picks. Instead
        // split into maximal contiguous runs (by document position) and emit
        // one range()/single-token spec per run, same as the multi-part
        // handling already used for left()/right() gap markers above.
        if (wordTokens.length === 0) return [];

        const sorted = [...wordTokens].sort((a, b) => this.positionOf(a) - this.positionOf(b));

        const runs = [[sorted[0]]];
        for (let i = 1; i < sorted.length; i++) {
            // Adjacent = no other word between them in the witness row.
            const isAdjacent = this.positionOf(sorted[i]) === this.positionOf(sorted[i - 1]) + 1;
            if (isAdjacent) {
                runs[runs.length - 1].push(sorted[i]);
            } else {
                runs.push([sorted[i]]);
            }
        }

        return runs.map(run => run.length >= 2
            ? `${prefix}:range(${run[0].tokenId}, ${run[run.length - 1].tokenId})`
            : `${prefix}:${run[0].tokenId}`
        );
    }


    buildNewFormatSavePayload() {
        // New-format only: turn the current token selection into a
        // { target, readings } payload for /apparatus/entry/create or
        // /apparatus/entry/update, or an { error } describing why the
        // current selection can't be saved. Dispatches to the transposition
        // branch when any reading group is in transposition (paired-click)
        // mode; otherwise auto-detects Addition/Omission/Substitution from
        // the shape of the lemma vs. each reading group's selection.
        const transpositionGroups = Object.keys(this.selectedReadingAna).filter(
            group => this.selectedReadingAna[group] === 'hc:TranspositionVariant'
        );
        if (transpositionGroups.length > 0) {
            return this.buildTranspositionSavePayload(transpositionGroups);
        }
        if (Object.values(this.selectedVerses).some(verses => verses && verses.length > 0)) {
            return this.buildVerseSavePayload();
        }

        const lemmaTokens = this.selectedTokens.lemma || [];
        if (lemmaTokens.length === 0) {
            return { error: 'Select at least one lemma token (from the base text row) before saving.' };
        }
        const nonBaseLemmaToken = lemmaTokens.find(t => t.witnessInfo.prefix !== this.leithsPrefix);
        if (nonBaseLemmaToken) {
            return { error: 'The lemma must be selected from the base text row only.' };
        }
        const targetParts = this.buildCorrespPartsForTokens(this.leithsPrefix, lemmaTokens);
        if (targetParts.length !== 1) {
            return { error: 'The lemma selection must resolve to a single location (one word, range, or gap position).' };
        }
        const target = targetParts[0];
        const lemmaIsGapOnly = lemmaTokens.every(t => t.isPreSpace || t.isPostSpace);
        const lemmaIsWordOnly = lemmaTokens.every(t => !t.isPreSpace && !t.isPostSpace);

        const readingGroupNames = Object.keys(this.selectedTokens).filter(
            group => group !== 'lemma' && this.selectedTokens[group] && this.selectedTokens[group].length > 0
        );
        if (readingGroupNames.length === 0) {
            if (this.lemmaAllowsNoReadings) {
                // A word division or surplus needs no other witness: the
                // base text's own reading is enough.
                return { target, readings: [] };
            }
            return { error: 'Select at least one reading (tokens from a witness other than the base text).' };
        }

        const readings = [];
        for (const group of readingGroupNames) {
            const tokens = this.selectedTokens[group];

            const isGapOnly = tokens.every(t => t.isPreSpace || t.isPostSpace);
            const isWordOnly = tokens.every(t => !t.isPreSpace && !t.isPostSpace);
            if (!isGapOnly && !isWordOnly) {
                return { error: `${group}: select either words or a single gap position, not both.` };
            }

            // Variant type is fully determined by the shape of the lemma vs.
            // this reading - no manual choice needed (see the plan's table:
            // word/word -> Substitution, gap/word -> Addition, word/gap ->
            // Omission, gap/gap -> error, at least one side needs a word).
            let ana;
            if (lemmaIsGapOnly && isGapOnly) {
                return { error: `${group}: the base text and this reading can't both be empty gap positions - at least one side must have a word.` };
            } else if (lemmaIsGapOnly && isWordOnly) {
                ana = 'hc:AdditionVariant';
            } else if (lemmaIsWordOnly && isGapOnly) {
                ana = 'hc:OmissionVariant';
            } else {
                ana = 'hc:SubstitutionVariant';
            }

            // Emendation markers (see test_data/emendatio/spec/): only ever
            // set explicitly in the variant-type select, and only kept while
            // the lemma is an emended span.
            const anaChoice = this.lemmaIsEmendation ? (this.selectedReadingAna[group] || '') : '';
            if (anaChoice === 'hc:BaseTextSupportingVariant') {
                ana = anaChoice;
            } else if (anaChoice === 'hc:CorrectionVariant') {
                ana += ' hc:CorrectionVariant';
            }

            const witGroups = {};
            tokens.forEach(token => {
                const witId = token.witnessInfo.witnessId;
                if (!witGroups[witId]) witGroups[witId] = [];
                witGroups[witId].push(token);
            });

            // The main witness's <ptr>s go first: the reading shows its text.
            const wit = this.mainFirst(Object.keys(witGroups), this.mainWitnessOf(group));
            const ptrs = [];
            wit.forEach(witId => {
                const witTokens = witGroups[witId];
                const parts = this.buildCorrespPartsForTokens(witTokens[0].witnessInfo.prefix, witTokens);
                ptrs.push(...parts);
            });

            readings.push({ wit, ana, ptrs });
        }

        return { target, readings };
    }

    buildTranspositionSavePayload(transpositionGroups) {
        // Lemma is selected normally (base-text tokens, any order) and
        // numbered by document position (see updateTranspositionNumbering).
        // Each transposition reading group's tokens are numbered by CLICK
        // order per witness - witness token #N pairs with lemma token #N, so
        // each witness present must contribute exactly as many tokens as the
        // lemma has.
        const lemmaTokens = this.selectedTokens.lemma || [];
        if (lemmaTokens.length === 0) {
            return { error: 'Select the base-text (lemma) tokens involved in the transposition first.' };
        }
        const nonBaseLemmaToken = lemmaTokens.find(t => t.witnessInfo.prefix !== this.leithsPrefix);
        if (nonBaseLemmaToken) {
            return { error: 'The lemma must be selected from the base text row only.' };
        }
        if (lemmaTokens.some(t => t.isPreSpace || t.isPostSpace)) {
            return { error: 'Transposition lemma tokens must be words, not gap positions.' };
        }
        const sortedLemma = [...lemmaTokens].sort((a, b) => this.positionOf(a) - this.positionOf(b));

        const mixedGroup = Object.keys(this.selectedTokens).find(group =>
            group !== 'lemma' && !transpositionGroups.includes(group) &&
            this.selectedTokens[group] && this.selectedTokens[group].length > 0
        );
        if (mixedGroup) {
            return { error: `${mixedGroup} has a normal token selection - a transposition entry can't mix transposition and non-transposition readings.` };
        }

        const readings = [];
        for (const group of transpositionGroups) {
            const tokens = (this.selectedTokens[group] || []).filter(t => !t.isPreSpace && !t.isPostSpace);
            if (tokens.length === 0) {
                return { error: `${group}: click the witness token(s) that correspond, in order, to the ${sortedLemma.length} lemma token(s).` };
            }

            const byWitness = {};
            tokens.forEach(t => {
                const witId = t.witnessInfo.witnessId;
                if (!byWitness[witId]) byWitness[witId] = [];
                byWitness[witId].push(t);
            });

            for (const [witId, witTokens] of Object.entries(byWitness)) {
                if (witTokens.length !== sortedLemma.length) {
                    return { error: `${group}: witness "${witId}" has ${witTokens.length} token(s) selected, but the lemma has ${sortedLemma.length} - select exactly the same number, in corresponding order.` };
                }
            }

            // One link per lemma position, covering every witness in this
            // group that shares it - not one link per (position, witness) -
            // so witnesses with an identical transposition pattern collapse
            // into a single <link target="base wit1 wit2 ..."/> instead of
            // duplicating the same base position once per witness.
            const witnessIds = Object.keys(byWitness);
            const links = sortedLemma.map((lemmaToken, index) => ({
                base: `${lemmaToken.witnessInfo.prefix}:${lemmaToken.tokenId}`,
                witnesses: witnessIds.map(witId => {
                    const witnessToken = byWitness[witId][index];
                    return `${witnessToken.witnessInfo.prefix}:${witnessToken.tokenId}`;
                })
            }));

            readings.push({ wit: witnessIds, ana: 'hc:TranspositionVariant', links });
        }

        return { target: null, readings };
    }

    getCurrentActiveEntry(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.entryKeys || tab.currentEntryIndex < 0) return null;
        const currentCorresp = tab.entryKeys[tab.currentEntryIndex];
        const currentEntries = tab.groupedEntries[currentCorresp];
        if (!currentEntries || tab.activeSubentryIndex < 0 || tab.activeSubentryIndex >= currentEntries.length) return null;
        return currentEntries[tab.activeSubentryIndex];
    }

    refreshApparatusEntriesInTab(tabId, freshEntries) {
        // Rebuilds a tab's whole apparatus-entries view from a fresh server
        // response after a create/update/delete - avoids reasoning about
        // stale entry.id/index values, which shift after any insert/delete.
        const tab = this.tabs.get(tabId);
        if (!tab) return;

        const synopticMap = tab.synopticMapData ? tab.synopticMapData.synoptic_map : {};
        const mergedEntries = this.mergeApparatusWithSynopticMap(freshEntries, synopticMap);

        const previousCorresp = tab.entryKeys ? tab.entryKeys[tab.currentEntryIndex] : null;

        tab.apparatusEntries = mergedEntries;
        tab.groupedEntries = this.groupEntriesByCorresp(mergedEntries);
        tab.entryKeys = Object.keys(tab.groupedEntries);
        tab.entryKeys.sort(this.entryKeyComparator(tab));

        const restoredIndex = previousCorresp ? tab.entryKeys.indexOf(previousCorresp) : -1;
        tab.currentEntryIndex = restoredIndex >= 0 ? restoredIndex : 0;

        if (tab.entryKeys.length > 0) {
            const currentEntries = tab.groupedEntries[tab.entryKeys[tab.currentEntryIndex]];
            tab.activeSubentryIndex = this.findFirstNonPlaceholderEntry(currentEntries);
        } else {
            tab.activeSubentryIndex = -1;
        }

        this.updateApparatusDisplay(tabId);
        this.markGapSymbolsWithContent(tab);
    }

    async saveNewEntryToServer(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return false;

        const payload = this.buildNewFormatSavePayload();
        if (payload.error) {
            this.showErrorPopup('Cannot Save Entry', payload.error);
            return false;
        }

        try {
            const response = await this.apiRequest('/apparatus/entry/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    target: payload.target,
                    readings: payload.readings,
                    verse_entry: !!payload.verse_entry,
                    target_verses: payload.target_verses
                })
            });

            if (!response.success) {
                this.showErrorPopup('Save Failed', response.error || 'Failed to save the new entry.');
                return false;
            }

            this.refreshApparatusEntriesInTab(tabId, response.apparatus_entries);
            return true;
        } catch (error) {
            this.showErrorPopup('Save Failed', `Error saving entry: ${error.message}`);
            return false;
        }
    }

    async saveEditedEntryToServer(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data || !this.editingEntry) return false;

        const payload = this.buildNewFormatSavePayload();
        if (payload.error) {
            this.showErrorPopup('Cannot Save Entry', payload.error);
            return false;
        }

        const entryIndex = (this.editingEntry.id || 1) - 1;

        try {
            const response = await this.apiRequest('/apparatus/entry/update', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    entry_index: entryIndex,
                    target: payload.target,
                    readings: payload.readings,
                    verse_entry: !!payload.verse_entry,
                    target_verses: payload.target_verses
                })
            });

            if (!response.success) {
                this.showErrorPopup('Save Failed', response.error || 'Failed to save changes to the entry.');
                return false;
            }

            this.refreshApparatusEntriesInTab(tabId, response.apparatus_entries);
            return true;
        } catch (error) {
            this.showErrorPopup('Save Failed', `Error saving entry: ${error.message}`);
            return false;
        }
    }

    async deleteCurrentEntryOnServer(tabId) {
        const tab = this.tabs.get(tabId);
        if (!tab || !tab.data) return;

        const entry = this.getCurrentActiveEntry(tabId);
        if (!entry || entry.is_placeholder) {
            this.showErrorPopup('Cannot Delete', 'No apparatus entry is currently selected.');
            return;
        }
        if (entry.lemma_is_explicit) {
            this.showErrorPopup('Cannot Delete', 'Entries with an explicit adopted-reading override cannot be deleted here yet.');
            return;
        }

        if (!confirm('Delete this apparatus entry? This cannot be undone.')) {
            return;
        }

        try {
            const response = await this.apiRequest('/apparatus/entry/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    apparatus_file: tab.data.apparatusFile,
                    project_directory: tab.data.projectDirectory,
                    entry_index: (entry.id || 1) - 1
                })
            });

            if (!response.success) {
                this.showErrorPopup('Delete Failed', response.error || 'Failed to delete the entry.');
                return;
            }

            this.refreshApparatusEntriesInTab(tabId, response.apparatus_entries);
        } catch (error) {
            this.showErrorPopup('Delete Failed', `Error deleting entry: ${error.message}`);
        }
    }

    handleAnaChange(tabId, group, value) {
        if (!group || group === 'lemma') return;
        if (value) {
            this.selectedReadingAna[group] = value;
        } else {
            delete this.selectedReadingAna[group];
        }
        // Show/clear the order-number badges immediately - don't wait for the
        // first reading-token click, the lemma is typically already selected
        // by the time Transposition is chosen here.
        this.updateTranspositionNumbering(tabId);
        this.updateMainWitnessSelect(tabId);
    }

    updateAnaSelectForGroup(tabId, group) {
        const select = document.getElementById(`reading-ana-select-${tabId}`);
        if (!select) return;

        // Addition/Omission/Substitution are auto-detected from the selection
        // shape; the manual choices are the emendation markers (creation and
        // editing, only when the lemma is an emended span) and Transposition
        // (creation only - existing entries can't be converted into or out
        // of a transposition here; enterEditMode already refuses to edit
        // transposition entries at all).
        const transpositionOption = select.querySelector('option[value="hc:TranspositionVariant"]');
        if (transpositionOption) transpositionOption.hidden = !this.creationMode;
        EMENDATION_MARKERS.forEach(value => {
            const option = select.querySelector(`option[value="${value}"]`);
            if (option) option.hidden = !this.lemmaIsEmendation;
        });
        if ((this.creationMode || this.editMode) && group && group !== 'lemma') {
            select.style.display = '';
            select.value = this.selectedReadingAna[group] || '';
        } else {
            select.style.display = 'none';
        }
        this.updateMainWitnessSelect(tabId);
    }

    // The witness ids a reading group's selection covers, in selection order.
    witnessesInGroup(group) {
        const ids = [];
        (this.selectedTokens[group] || []).forEach(t => {
            const id = t.witnessInfo && t.witnessInfo.witnessId;
            if (id && !ids.includes(id)) ids.push(id);
        });
        (this.selectedVerses[group] || []).forEach(v => {
            if (v.witnessId && !ids.includes(v.witnessId)) ids.push(v.witnessId);
        });
        return ids;
    }

    // A reading group's main witness: the chosen one while it is still part
    // of the selection, else the first witness selected.
    mainWitnessOf(group) {
        const ids = this.witnessesInGroup(group);
        const chosen = this.selectedMainWitness[group];
        return ids.includes(chosen) ? chosen : ids[0];
    }

    // ids reordered so the main witness comes first (others keep their order).
    mainFirst(ids, main) {
        return ids.includes(main) ? [main, ...ids.filter(id => id !== main)] : ids;
    }

    // The "Main witness" select: shown in creation/edit mode for the current
    // reading group once it covers two or more witnesses (not for the lemma
    // or a transposition, whose readings have no main witness).
    updateMainWitnessSelect(tabId) {
        const select = document.getElementById(`reading-main-select-${tabId}`);
        if (!select) return;
        const group = this.currentReadingGroup;
        const ids = group && group !== 'lemma' ? this.witnessesInGroup(group) : [];
        const show = (this.creationMode || this.editMode) && ids.length > 1
            && this.selectedReadingAna[group] !== 'hc:TranspositionVariant';
        if (!show) {
            select.style.display = 'none';
            return;
        }
        select.innerHTML = ids.map(id =>
            `<option value="${this.escapeHtml(id)}">Main: ${this.escapeHtml(this.formatSigla([id]))}</option>`
        ).join('');
        select.value = this.mainWitnessOf(group);
        select.style.display = '';
    }

    async refreshLemmaEmendation(tabId) {
        // Ask the backend whether the current lemma selection is an emended
        // span (/apparatus/emendation-check) - only then are the emendation
        // markers offered. When it isn't, marker choices are dropped (the
        // readings fall back to auto). Readings are never classified by
        // their text: the markers are always the editor's choice.
        const request = ++this.lemmaEmendationRequest;
        const lemmaTokens = this.selectedTokens.lemma || [];
        let isEmendation = false;
        let isWordDivision = false;
        let allowsNoReadings = false;
        if (lemmaTokens.length > 0 && lemmaTokens.every(t => t.witnessInfo && t.witnessInfo.prefix === this.leithsPrefix)) {
            const parts = this.buildCorrespPartsForTokens(this.leithsPrefix, lemmaTokens);
            if (parts.length === 1) {
                try {
                    const response = await this.apiRequest('/apparatus/emendation-check', {
                        method: 'POST',
                        body: JSON.stringify({ target: parts[0] })
                    });
                    // A word division takes the same markers.
                    allowsNoReadings = this.allowsNoReadings(response);
                    isWordDivision = !!response.is_word_division;
                    isEmendation = !!response.is_emendation || isWordDivision;
                } catch (error) {
                    console.error('Emendation check failed:', error);
                }
            }
        }
        if (request !== this.lemmaEmendationRequest) return; // a newer check is under way

        this.lemmaIsEmendation = isEmendation;
        this.lemmaAllowsNoReadings = allowsNoReadings;
        if (!isEmendation) {
            Object.keys(this.selectedReadingAna).forEach(group => {
                if (EMENDATION_MARKERS.includes(this.selectedReadingAna[group])) {
                    delete this.selectedReadingAna[group];
                }
            });
        }
        this.updateAnaSelectForGroup(tabId, this.currentReadingGroup);
    }

}

document.addEventListener('DOMContentLoaded', () => {
    window.heiCritApp = new HeiCritApp();
});