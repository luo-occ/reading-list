import { chromium, Browser, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';

// Types
interface MailboxLocation {
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  priceText: string;
  url: string;
}

interface ValidatedAddress extends MailboxLocation {
  smartyResult: {
    rdi: string;
    cmra: string;
    isResidential: boolean;
    isNotCMRA: boolean;
    passed: boolean;
  };
}

interface ResultData {
  timestamp: string;
  totalScraped: number;
  filteredByPrice: number;
  passedValidation: number;
  addresses: ValidatedAddress[];
  allFilteredAddresses?: MailboxLocation[];
  apiStatus?: string;
}

// Constants
const SMARTY_DEMO_URL = 'https://www.smarty.com/products/single-address';
const ANYTIME_MAILBOX_TX_URL = 'https://www.anytimemailbox.com/l/usa/texas?city=all';
const MAX_PRICE = 10; // $10/month (strictly less than)
const OUTPUT_PATH = path.join(__dirname, '../../data/address-result.json');

// Rate limiting helper
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Scrape all Texas locations from Anytime Mailbox website
 * Targets the .left-plans container which holds all location cards
 */
async function scrapeAnytimeMailbox(page: Page): Promise<MailboxLocation[]> {
  console.log('\n📍 Scraping Anytime Mailbox Texas locations...');
  console.log(`   URL: ${ANYTIME_MAILBOX_TX_URL}`);

  await page.goto(ANYTIME_MAILBOX_TX_URL, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });

  // Wait for content to load
  await sleep(5000);

  // Wait for the left-plans container to load
  await sleep(3000);

  // Find the left-plans container and scroll within it to load all locations
  const leftPlansExists = await page.$('.left-plans');
  if (leftPlansExists) {
    console.log('   Found .left-plans container, scrolling to load all locations...');

    // Scroll within the left-plans container
    let scrollAttempts = 0;
    const maxScrollAttempts = 50;

    while (scrollAttempts < maxScrollAttempts) {
      const scrolled = await page.evaluate(() => {
        const container = document.querySelector('.left-plans');
        if (container) {
          const previousScrollTop = container.scrollTop;
          container.scrollTop += 500;
          return container.scrollTop !== previousScrollTop;
        }
        return false;
      });

      if (!scrolled) break;
      scrollAttempts++;
      await sleep(300);
    }

    console.log(`   Scrolled ${scrollAttempts} times`);

    // Scroll back to top
    await page.evaluate(() => {
      const container = document.querySelector('.left-plans');
      if (container) container.scrollTop = 0;
    });
    await sleep(500);
  }

  // Extract location data from the .left-plans container
  const locations = await page.evaluate(() => {
    const results: {
      name: string;
      address: string;
      city: string;
      state: string;
      zip: string;
      price: number;
      priceText: string;
      url: string;
    }[] = [];

    const processedAddresses = new Set<string>();

    // Target the .left-plans container
    const leftPlans = document.querySelector('.left-plans') as HTMLElement | null;
    if (!leftPlans) {
      console.log('No .left-plans container found');
      return results;
    }

    // Each location card is a direct child or nested within .left-plans
    // Structure appears to be:
    // - Location name (bold/header)
    // - Street address
    // - City, TX ZIP
    // - "Starting from US$ X.XX / month"
    // - SELECT PLAN button

    // Find all location blocks - they seem to be separated by structure
    // Let's parse the text content line by line
    const textContent = leftPlans.innerText;
    const lines = textContent
      .split('\n')
      .map((l: string) => l.trim())
      .filter((l: string) => l);

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      // Skip common navigation/UI elements
      if (
        line === 'SELECT PLAN' ||
        line === 'TOP RATED' ||
        line.includes('locations found') ||
        line === 'Select a City' ||
        line.match(/^\d+\.\d+\s*miles?$/i)
      ) {
        i++;
        continue;
      }

      // Look for a pattern: Name, then address (starts with number), then City, TX ZIP
      // Check if next line looks like a street address (starts with a number)
      if (i + 2 < lines.length) {
        const potentialName = line;
        const potentialStreet = lines[i + 1];
        const potentialCityStateZip = lines[i + 2];

        // Skip "TOP RATED" badge if present
        let streetIndex = i + 1;
        if (potentialStreet === 'TOP RATED' && i + 3 < lines.length) {
          streetIndex = i + 2;
        }

        const actualStreet = lines[streetIndex];
        const actualCityStateZip = lines[streetIndex + 1];

        // Check if street starts with a number (address pattern)
        const streetPattern = /^\d+/;
        // Check if city/state/zip matches pattern
        const cityStateZipPattern = /^([A-Za-z\s]+),?\s*TX\s*(\d{5})$/;

        if (streetPattern.test(actualStreet)) {
          const cityMatch = actualCityStateZip?.match(cityStateZipPattern);

          if (cityMatch) {
            // Found a valid location! Now look for price in nearby lines
            let price = 0;
            let priceText = 'Unknown';

            // Look for price in the next few lines
            for (let j = streetIndex + 2; j < Math.min(streetIndex + 5, lines.length); j++) {
              const priceLine = lines[j];
              // Pattern: "Starting from US$ 9.99 / month" or "US$ 9.99 / month"
              const priceMatch = priceLine.match(/(?:US\$|Starting from\s*US\$?)\s*([\d.]+)/i);
              if (priceMatch) {
                price = parseFloat(priceMatch[1]);
                priceText = `$${price}/month`;
                break;
              }
            }

            const addressKey = `${actualStreet}-${cityMatch[2]}`;
            if (!processedAddresses.has(addressKey)) {
              processedAddresses.add(addressKey);

              // The name might actually be the price if parsing got offset
              // Use city as fallback name, and extract price from potentialName if it contains price
              let locationName = potentialName;
              let finalPrice = price;
              let finalPriceText = priceText;

              // Check if potentialName is actually a price (e.g., "US$ 9.99 / month")
              const namePriceMatch = potentialName.match(/US\$\s*([\d.]+)/i);
              if (namePriceMatch) {
                finalPrice = parseFloat(namePriceMatch[1]);
                finalPriceText = `$${finalPrice}/month`;
                locationName = cityMatch[1].trim(); // Use city as name
              }

              results.push({
                name: locationName,
                address: actualStreet,
                city: cityMatch[1].trim(),
                state: 'TX',
                zip: cityMatch[2],
                price: finalPrice,
                priceText: finalPriceText,
                url: window.location.href,
              });
            }

            // Skip past this location block
            i = streetIndex + 2;
            continue;
          }
        }
      }

      i++;
    }

    return results;
  });

  console.log(`   Found ${locations.length} locations from .left-plans`);
  return locations;
}

/**
 * Scrape location details - now just calls scrapeAnytimeMailbox which properly handles .left-plans
 */
async function scrapeLocationDetails(page: Page): Promise<MailboxLocation[]> {
  // Use the main scraping function that targets .left-plans
  return await scrapeAnytimeMailbox(page);
}

/**
 * Extract locations directly from the listing page content
 */
async function extractLocationsFromPageContent(page: Page): Promise<MailboxLocation[]> {
  console.log('   Extracting from page content structure...');

  // Get the page HTML and try to find location blocks
  const locations = await page.evaluate(() => {
    const results: {
      name: string;
      address: string;
      city: string;
      state: string;
      zip: string;
      price: number;
      priceText: string;
      url: string;
    }[] = [];

    // Look for text blocks that match the location pattern
    const textContent = document.body.innerText;
    const lines = textContent
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l);

    for (let i = 0; i < lines.length - 3; i++) {
      // Pattern: city name, then address, then city/state/zip, then price
      const line1 = lines[i];
      const line2 = lines[i + 1];
      const line3 = lines[i + 2];
      const line4 = lines[i + 3];
      const line5 = lines[i + 4] || '';
      const line6 = lines[i + 5] || '';

      // Check if line2 looks like a street address
      const streetPattern = /^\d+[^,]+(?:St|Ave|Blvd|Rd|Dr|Hwy|Pkwy|Way|Ln|Ct|Expy|Loop|FM|US|RR|RM)/i;
      // Check if line3 is city, TX ZIP
      const cityStateZipPattern = /^([A-Za-z\s]+),?\s*TX\s*(\d{5})$/;
      // Check if any nearby line contains price - look for various patterns
      const pricePattern = /(?:US\$\s*|Starting from\s*(?:US\$\s*)?|\$)\s*([\d.]+)/i;

      if (streetPattern.test(line2)) {
        const cityMatch = line3.match(cityStateZipPattern);

        if (cityMatch) {
          // Search for price in nearby lines
          const combinedText = [line4, line5, line6].join(' ');
          const priceMatch = combinedText.match(pricePattern);

          results.push({
            name: line1,
            address: line2,
            city: cityMatch[1].trim(),
            state: 'TX',
            zip: cityMatch[2],
            price: priceMatch ? parseFloat(priceMatch[1]) : 0,
            priceText: priceMatch ? `$${priceMatch[1]}/month` : 'Unknown',
            url: window.location.href,
          });
        }
      }
    }

    return results;
  });

  console.log(`   Extracted ${locations.length} locations from content`);
  return locations;
}

/**
 * Filter locations by max price
 * Include locations with price=0 (unknown price) for manual verification
 */
function filterByPrice(
  locations: MailboxLocation[],
  maxPrice: number,
  includeUnknown: boolean = true
): MailboxLocation[] {
  return locations.filter((loc) => {
    if (loc.price === 0) return includeUnknown; // Include unknown prices for manual check
    return loc.price < maxPrice;
  });
}

/**
 * Validate address using Smarty demo page via Playwright
 */
async function validateWithSmartyDemo(page: Page, address: MailboxLocation): Promise<ValidatedAddress> {
  const fullAddress = `${address.address}, ${address.city}, ${address.state} ${address.zip}`;

  try {
    // Find the street address input - the demo page has a specific input for street
    const streetInput = await page.$('input#street, input[name="street"], input[placeholder*="Street"]');

    if (streetInput) {
      // Clear and fill the street input
      await streetInput.click({ clickCount: 3 });
      await streetInput.fill(fullAddress);
    } else {
      // Fallback: try any visible text input
      const inputs = await page.$$('input[type="text"]:visible');
      if (inputs.length > 0) {
        await inputs[0].click({ clickCount: 3 });
        await inputs[0].fill(fullAddress);
      }
    }

    await sleep(500);

    // Click the submit/lookup button
    const buttonSelectors = [
      'button:has-text("Submit")',
      'button:has-text("Lookup")',
      'button:has-text("Search")',
      'button:has-text("Verify")',
      'button[type="submit"]',
      'input[type="submit"]',
    ];

    let clicked = false;
    for (const selector of buttonSelectors) {
      try {
        const button = await page.$(selector);
        if (button) {
          await button.click();
          clicked = true;
          break;
        }
      } catch {
        continue;
      }
    }

    if (!clicked) {
      // Try pressing Enter
      await page.keyboard.press('Enter');
    }

    // Wait for results to load
    await sleep(3000);

    // Try to extract JSON results from the page (Smarty shows JSON output)
    const pageContent = await page.content();
    const pageText = await page.evaluate(() => document.body.innerText);

    let rdi = 'Unknown';
    let cmra = 'Unknown';

    // Look for JSON-formatted results - the demo shows JSON with "rdi" and "dpv_cmra"
    // Pattern: "rdi": "Commercial" or "rdi": "Residential"
    const rdiJsonMatch = pageContent.match(/"rdi"\s*:\s*"([^"]+)"/i) || pageText.match(/"rdi"\s*:\s*"([^"]+)"/i);
    if (rdiJsonMatch) {
      rdi = rdiJsonMatch[1];
    } else {
      // Try looking for RDI in a table or list format
      const rdiTextMatch =
        pageText.match(/RDI[:\s]+([A-Za-z]+)/i) || pageText.match(/Residential.*Indicator[:\s]+([A-Za-z]+)/i);
      if (rdiTextMatch) {
        rdi = rdiTextMatch[1];
      }
    }

    // Pattern: "dpv_cmra": "Y" or "dpv_cmra": "N"
    const cmraJsonMatch =
      pageContent.match(/"dpv_cmra"\s*:\s*"([YN])"/i) || pageText.match(/"dpv_cmra"\s*:\s*"([YN])"/i);
    if (cmraJsonMatch) {
      cmra = cmraJsonMatch[1].toUpperCase();
    } else {
      // Try looking for CMRA in a table format
      const cmraTextMatch = pageText.match(/CMRA[:\s]+([YN])/i) || pageText.match(/dpv_cmra[:\s]+([YN])/i);
      if (cmraTextMatch) {
        cmra = cmraTextMatch[1].toUpperCase();
      }
    }

    const isResidential = rdi.toLowerCase() === 'residential';
    const isNotCMRA = cmra === 'N';

    return {
      ...address,
      smartyResult: {
        rdi,
        cmra,
        isResidential,
        isNotCMRA,
        passed: isResidential && isNotCMRA,
      },
    };
  } catch (error: any) {
    return {
      ...address,
      smartyResult: {
        rdi: 'Error',
        cmra: 'Error',
        isResidential: false,
        isNotCMRA: false,
        passed: false,
      },
    };
  }
}

/**
 * Validate all addresses using Smarty demo page
 */
async function validateAddresses(locations: MailboxLocation[]): Promise<ValidatedAddress[]> {
  console.log(`\n🔍 Validating ${locations.length} addresses using Smarty demo page...`);
  console.log(`   URL: ${SMARTY_DEMO_URL}\n`);

  const browser = await chromium.launch({ headless: false }); // Use headed mode to see what's happening
  const page = await browser.newPage();

  const validated: ValidatedAddress[] = [];

  try {
    // Navigate to Smarty demo page
    console.log('   Loading Smarty demo page...');
    await page.goto(SMARTY_DEMO_URL, {
      waitUntil: 'networkidle',
      timeout: 60000,
    });
    await sleep(3000);

    // Process each address
    for (let i = 0; i < locations.length; i++) {
      const location = locations[i];
      process.stdout.write(
        `  [${i + 1}/${locations.length}] ${location.address}, ${location.city}, ${location.state} ${location.zip}`
      );

      const result = await validateWithSmartyDemo(page, location);
      validated.push(result);

      if (result.smartyResult.rdi === 'Error') {
        console.log(` - ⚠️ Error`);
      } else if (result.smartyResult.passed) {
        console.log(` - ✅ PASSED (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
      } else {
        console.log(` - ❌ (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
      }

      // Rate limiting: wait between requests
      await sleep(1500);

      // Save intermediate results every 10 addresses
      if ((i + 1) % 10 === 0) {
        saveResults(validated, locations.length, locations.length);
        console.log(`   💾 Intermediate save at ${i + 1} addresses`);
      }
    }
  } finally {
    await browser.close();
  }

  return validated;
}

/**
 * Save results to JSON file
 */
function saveResults(
  validated: ValidatedAddress[],
  totalLocations: number,
  filteredByPrice: number,
  allFilteredAddresses?: MailboxLocation[]
): void {
  const passedAddresses = validated.filter((v) => v.smartyResult.passed);
  const validatedAddresses = validated.filter(
    (v) => v.smartyResult.rdi !== 'Not Validated' && v.smartyResult.rdi !== 'Error'
  );

  const result: ResultData & {
    validatedAddresses?: ValidatedAddress[];
    failedAddresses?: ValidatedAddress[];
  } = {
    timestamp: new Date().toISOString(),
    totalScraped: totalLocations,
    filteredByPrice,
    passedValidation: passedAddresses.length,
    addresses: passedAddresses,
  };

  // Include all validated addresses (passed or failed) for reference
  result.validatedAddresses = validatedAddresses;

  // Include failed addresses for manual review
  const failedAddresses = validatedAddresses.filter((v) => !v.smartyResult.passed);
  result.failedAddresses = failedAddresses;

  // Include all filtered addresses
  if (allFilteredAddresses) {
    result.allFilteredAddresses = allFilteredAddresses;
  }

  // Ensure directory exists
  const dir = path.dirname(OUTPUT_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2));
}

/**
 * Main function
 */
async function main(): Promise<void> {
  console.log('═'.repeat(60));
  console.log('🏠 Anytime Mailbox Address Validator');
  console.log('═'.repeat(60));
  console.log(`📋 Criteria:`);
  console.log(`   - State: Texas`);
  console.log(`   - Max Price: <$${MAX_PRICE}/month`);
  console.log(`   - RDI: Residential`);
  console.log(`   - CMRA: N (Not a Commercial Mail Receiving Agency)`);
  console.log('═'.repeat(60));

  // Check for flags
  const scrapeOnly = process.argv.includes('--scrape-only');
  const validateOnly = process.argv.includes('--validate-only');
  const sampleMode = process.argv.includes('--sample');
  const sampleSize = parseInt(process.argv[process.argv.indexOf('--sample') + 1]) || 10;

  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  try {
    let allLocations: MailboxLocation[] = [];

    if (validateOnly) {
      // Load previously scraped data
      if (fs.existsSync(OUTPUT_PATH)) {
        const existingData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8'));
        allLocations = existingData.allFilteredAddresses || [];
        console.log(`\n📂 Loaded ${allLocations.length} locations from previous scrape`);
      } else {
        console.log('\n❌ No previous scrape data found. Run without --validate-only first.');
        return;
      }
    } else {
      // Step 1: Scrape locations from Anytime Mailbox
      console.log('\n📦 Step 1: Scraping Texas locations from Anytime Mailbox...');

      // Try the detailed scraping approach first
      allLocations = await scrapeLocationDetails(page);

      // If that didn't work, try the listing page approach
      if (allLocations.length === 0) {
        allLocations = await scrapeAnytimeMailbox(page);
      }

      if (allLocations.length === 0) {
        console.log('\n❌ Could not scrape any locations from the website.');
        console.log('   The website structure may have changed.');
        console.log('   Please check the URL manually:', ANYTIME_MAILBOX_TX_URL);
        return;
      }

      console.log(`\n✓ Scraped ${allLocations.length} Texas locations`);

      // Save ALL scraped data for debugging
      const debugPath = path.join(__dirname, '../../data/address-scraped-raw.json');
      fs.writeFileSync(
        debugPath,
        JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            totalScraped: allLocations.length,
            locations: allLocations,
          },
          null,
          2
        )
      );
      console.log(`💾 Raw scraped data saved to: ${debugPath}`);

      // Show sample of scraped data
      console.log('\n📋 Sample of scraped addresses:');
      allLocations.slice(0, 5).forEach((loc, i) => {
        console.log(`   ${i + 1}. ${loc.name}: ${loc.address}, ${loc.city}, TX ${loc.zip} - ${loc.priceText}`);
      });

      // Filter by price (include unknown prices)
      const affordableLocations = filterByPrice(allLocations, MAX_PRICE, true);
      console.log(`\n✓ ${affordableLocations.length} locations under $${MAX_PRICE}/month (including unknown prices)`);

      allLocations = affordableLocations;

      // Save filtered data
      saveResults([], allLocations.length, allLocations.length, allLocations);
      console.log(`💾 Filtered data saved to: ${OUTPUT_PATH}`);

      if (scrapeOnly) {
        console.log('\n📋 Scrape-only mode. Skipping validation.');
        console.log('   Run with --validate-only to validate the scraped addresses.');
        return;
      }
    }

    if (allLocations.length === 0) {
      console.log(`\n⚠️ No locations found under $${MAX_PRICE}/month.`);
      return;
    }

    // Step 2: Validate with Smarty
    console.log('\n📦 Step 2: Validating addresses with Smarty...');

    const locationsToValidate = sampleMode ? allLocations.slice(0, sampleSize) : allLocations;

    if (sampleMode) {
      console.log(`\n📌 Sample mode: validating first ${sampleSize} addresses only`);
    }

    // Close the scraping browser and open a new one for Smarty
    await browser.close();

    const validated = await validateAddresses(locationsToValidate);

    // Save final results
    saveResults(validated, allLocations.length, allLocations.length, allLocations);
    console.log(`\n💾 Results saved to: ${OUTPUT_PATH}`);

    // Summary
    const passed = validated.filter((v) => v.smartyResult.passed);
    const validCount = validated.filter((v) => v.smartyResult.rdi !== 'Error').length;

    console.log('\n' + '═'.repeat(60));
    console.log('📊 SUMMARY');
    console.log('═'.repeat(60));
    console.log(`   Total locations scraped: ${allLocations.length}`);
    console.log(`   Under $${MAX_PRICE}/month: ${allLocations.length}`);
    console.log(`   Successfully validated: ${validCount}`);
    console.log(`   Passed (Residential + CMRA=N): ${passed.length}`);
    console.log('═'.repeat(60));

    if (passed.length > 0) {
      console.log('\n✅ QUALIFYING ADDRESSES (Residential, CMRA=N, <$10/month):');
      passed.forEach((addr, i) => {
        console.log(`\n${i + 1}. ${addr.name}`);
        console.log(`   Address: ${addr.address}, ${addr.city}, ${addr.state} ${addr.zip}`);
        console.log(`   Price: ${addr.priceText}`);
        console.log(`   RDI: ${addr.smartyResult.rdi}, CMRA: ${addr.smartyResult.cmra}`);
      });
    } else {
      console.log('\n❌ No addresses passed all validation criteria (Residential + CMRA=N).');
      console.log('   Note: Most mailbox services are classified as Commercial by Smarty.');
    }

    if (sampleMode && allLocations.length > sampleSize) {
      console.log(`\n📋 Remaining ${allLocations.length - sampleSize} addresses need validation.`);
      console.log('   Run without --sample to validate all addresses.');
    }
  } catch (error) {
    console.error('❌ Fatal error:', error);
    await browser.close();
    process.exit(1);
  }
}

// Run
main();
