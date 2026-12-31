import { escapeHtml } from '../utils/helpers.js';
import { renderCategoryIconSvg } from '../utils/categoryIcons.js';

export class CustomSelect {
    static openInstance = null;

    constructor(originalSelect) {
        this.originalSelect = originalSelect;
        this.originalSelect.style.display = 'none';
        this.customSelect = null;
        this.trigger = null;
        this.optionsList = null;
        this.isOpen = false;

        this._handleDocumentClick = (e) => {
            if (
                this.isOpen &&
                !this.customSelect.contains(e.target) &&
                !this.optionsList.contains(e.target)
            ) {
                this.close();
            }
        };

        this._handleKeydown = (e) => {
            if (this.isOpen && e.key === 'Escape') {
                e.stopPropagation();
                this.close();
                this.trigger?.focus?.();
            }
        };

        this._handleViewportChange = (e) => {
            if (!this.isOpen) return;
            if (e?.type === 'scroll' && e.target && (e.target === this.optionsList || this.optionsList.contains(e.target))) {
                return;
            }
            this.positionDropdown();
        };

        this.init();
        this.setupObservers();
    }

    init() {
        this.customSelect = document.createElement('div');
        this.customSelect.classList.add('custom-select-container');

        this.originalSelect.customSelect = this;

        this.render();

        this.originalSelect.parentNode.insertBefore(this.customSelect, this.originalSelect.nextSibling);

        document.addEventListener('click', this._handleDocumentClick);
    }

    render() {
        this.customSelect.innerHTML = '';

        this.trigger = document.createElement('div');
        this.trigger.classList.add('select-trigger');
        this.trigger.setAttribute('tabindex', '0');
        this.trigger.setAttribute('role', 'combobox');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.updateTriggerText();

        this.trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggle();
        });

        this.trigger.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.toggle();
            }
        });

        this.optionsList = document.createElement('div');
        this.optionsList.classList.add('custom-options');
        this.optionsList.setAttribute('role', 'listbox');
        this.optionsList.addEventListener('click', (e) => e.stopPropagation());

        this.buildOptions();

        const arrow = document.createElement('div');
        arrow.classList.add('select-arrow');
        arrow.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
        this.trigger.appendChild(arrow);

        this.customSelect.appendChild(this.trigger);
        this.customSelect.appendChild(this.optionsList);
    }

    buildOptions() {
        const groups = this.originalSelect.querySelectorAll('optgroup');
        const directOptions = this.originalSelect.querySelectorAll(':scope > option');

        if (directOptions.length > 0) {
            directOptions.forEach(opt => {
                this.optionsList.appendChild(this.createOptionElement(opt));
            });
        }

        groups.forEach(group => {
            const groupLabel = document.createElement('div');
            groupLabel.classList.add('custom-option-group');
            groupLabel.textContent = group.label;
            this.optionsList.appendChild(groupLabel);

            const groupOptions = group.querySelectorAll('option');
            groupOptions.forEach(opt => {
                this.optionsList.appendChild(this.createOptionElement(opt));
            });
        });
    }

    createOptionElement(option) {
        const div = document.createElement('div');
        div.classList.add('custom-option');
        div.setAttribute('role', 'option');
        div.innerHTML = this.formatOptionContent(option);
        div.dataset.value = option.value;

        if (option.selected) {
            div.classList.add('selected');
        }

        div.addEventListener('click', (e) => {
            e.stopPropagation();
            this.selectOption(option);
        });

        return div;
    }

    selectOption(optionElement) {
        this.originalSelect.value = optionElement.value;

        const event = new Event('change', { bubbles: true });
        this.originalSelect.dispatchEvent(event);

        this.updateTriggerText();
        this.close();

        const allOptions = this.optionsList.querySelectorAll('.custom-option');
        allOptions.forEach(el => el.classList.remove('selected'));

        const selected = Array.from(allOptions).find(el => el.dataset.value === optionElement.value);
        if (selected) selected.classList.add('selected');
    }

    updateTriggerText() {
        const selectedOption = this.originalSelect.options[this.originalSelect.selectedIndex];
        if (selectedOption) {
            let textSpan = this.trigger.querySelector('.trigger-text');
            if (!textSpan) {
                textSpan = document.createElement('div');
                textSpan.classList.add('trigger-text');
                this.trigger.prepend(textSpan);
            }
            textSpan.innerHTML = this.formatOptionContent(selectedOption);
        }
    }

    toggle() {
        if (this.isOpen) {
            this.close();
        } else {
            this.open();
        }
    }

    positionDropdown() {
        if (!this.trigger || !this.optionsList) return;
        const rect = this.trigger.getBoundingClientRect();

        // Se o gatilho saiu da tela ou foi ocultado (ex.: modal fechado), fecha o menu
        if (
            (rect.width === 0 && rect.height === 0) ||
            rect.bottom < 0 ||
            rect.top > window.innerHeight
        ) {
            this.close();
            return;
        }

        const gap = 6;
        const edgeMargin = 10;
        const preferredMaxHeight = 260;

        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const width = Math.min(rect.width, viewportW - edgeMargin * 2);
        const left = Math.max(edgeMargin, Math.min(rect.left, viewportW - width - edgeMargin));

        const spaceBelow = viewportH - rect.bottom - edgeMargin;
        const spaceAbove = rect.top - edgeMargin;
        const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;

        this.optionsList.style.left = `${Math.round(left)}px`;
        this.optionsList.style.right = 'auto';
        this.optionsList.style.width = `${Math.round(width)}px`;

        if (openUpward) {
            const maxH = Math.max(100, Math.min(preferredMaxHeight, Math.floor(spaceAbove - gap)));
            this.optionsList.style.top = 'auto';
            this.optionsList.style.bottom = `${Math.round(viewportH - rect.top + gap)}px`;
            this.optionsList.style.maxHeight = `${maxH}px`;
            this.optionsList.classList.add('open-up');
        } else {
            const maxH = Math.max(100, Math.min(preferredMaxHeight, Math.floor(spaceBelow - gap)));
            this.optionsList.style.bottom = 'auto';
            this.optionsList.style.top = `${Math.round(rect.bottom + gap)}px`;
            this.optionsList.style.maxHeight = `${maxH}px`;
            this.optionsList.classList.remove('open-up');
        }
    }

    open() {
        if (CustomSelect.openInstance && CustomSelect.openInstance !== this) {
            CustomSelect.openInstance.close();
        }

        // Portal no body evita corte por overflow: hidden/auto de modais e cards
        if (this.optionsList.parentNode !== document.body) {
            document.body.appendChild(this.optionsList);
        }

        this.customSelect.classList.add('active');
        this.trigger.setAttribute('aria-expanded', 'true');
        this.optionsList.classList.add('custom-options-portal', 'open');
        this.isOpen = true;
        CustomSelect.openInstance = this;

        this.positionDropdown();

        const selectedEl = this.optionsList.querySelector('.custom-option.selected');
        if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
            selectedEl.scrollIntoView({ block: 'nearest' });
        }

        window.addEventListener('resize', this._handleViewportChange);
        window.addEventListener('scroll', this._handleViewportChange, true);
        document.addEventListener('keydown', this._handleKeydown);
    }

    close() {
        if (!this.isOpen && !this.optionsList.classList.contains('open')) return;

        this.customSelect.classList.remove('active');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.optionsList.classList.remove('open', 'open-up', 'custom-options-portal');
        this.optionsList.style.top = '';
        this.optionsList.style.bottom = '';
        this.optionsList.style.left = '';
        this.optionsList.style.right = '';
        this.optionsList.style.width = '';
        this.optionsList.style.maxHeight = '';
        this.isOpen = false;

        if (CustomSelect.openInstance === this) {
            CustomSelect.openInstance = null;
        }

        window.removeEventListener('resize', this._handleViewportChange);
        window.removeEventListener('scroll', this._handleViewportChange, true);
        document.removeEventListener('keydown', this._handleKeydown);

        // Devolve o nó para dentro do container original para manter o DOM limpo
        if (this.customSelect.isConnected && this.optionsList.parentNode !== this.customSelect) {
            this.customSelect.appendChild(this.optionsList);
        }
    }

    setupObservers() {
        this.observer = new MutationObserver(() => {
            this.optionsList.innerHTML = '';
            this.buildOptions();
            this.updateTriggerText();
            if (this.isOpen) {
                this.positionDropdown();
            }
        });

        this.observer.observe(this.originalSelect, { childList: true, subtree: true });

        this.originalSelect.addEventListener('change', () => {
            this.updateTriggerText();
            const allOptions = this.optionsList.querySelectorAll('.custom-option');
            allOptions.forEach(el => {
                if (el.dataset.value === this.originalSelect.value) el.classList.add('selected');
                else el.classList.remove('selected');
            });
        });
    }

    formatOptionContent(option) {
        const iconKey = option?.dataset?.iconKey;
        const text = String(option?.textContent || '').trim();
        if (iconKey) {
            return `<span class="opt-icon select-cat-icon cat-tone-${escapeHtml(iconKey)}">${renderCategoryIconSvg(iconKey, 16)}</span><span class="opt-text">${escapeHtml(text)}</span>`;
        }
        return this.formatContent(text);
    }

    formatContent(text) {
        const trimmed = String(text || '').trim();
        const emojiMatch = trimmed.match(/^(\p{Emoji_Presentation}|\p{Emoji}\uFE0F)/u);
        if (emojiMatch) {
            const emoji = emojiMatch[0];
            const rest = trimmed.substring(emoji.length).trim();
            return `<span class="opt-icon">${escapeHtml(emoji)}</span><span class="opt-text">${escapeHtml(rest)}</span>`;
        }
        return escapeHtml(trimmed);
    }
}
