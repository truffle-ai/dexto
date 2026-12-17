// `workspace gigs propose` and `workspace gigs withdraw`: send or take back your proposal on a
// Gig, over the Gigs finding tool's submit_bid and withdraw_bid actions.

import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import {
    argument,
    flag,
    integerOption,
    requiredOption,
    stringOption,
    UsageError,
    YES_OPTION,
    type Command,
    type CommandContext,
    type CommandInput,
    type OptionSpec,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { agreeToCall, listWorkspaceTools, queryWorkspaceTool, toolCallLevel } from './workspace.js';

const TOOL = 'dexto_gigs_finding';

type ProposalChange =
    | {
          action: 'submit_bid';
          approach: string;
          deliveryEstimate: string;
          gigId: string;
          price?: { amountMinor: number; currency: string };
      }
    | { action: 'withdraw_bid'; bidId: string };

const BidReplySchema = z
    .object({
        bid: z
            .object({
                approach: z.string(),
                deliveryEstimate: z.string(),
                gig: z.object({ title: z.string() }).passthrough(),
                id: z.string(),
                price: z.object({ amountMinor: z.number(), currency: z.string() }).nullable(),
                status: z.string(),
            })
            .passthrough()
            .nullable(),
    })
    .passthrough();

/** `--price` and `--currency` together, as the Gigs money shape; neither leaves the price out. */
function priceOf(input: CommandInput): { price?: { amountMinor: number; currency: string } } {
    const amountMinor = integerOption(input, 'price');
    const currency = stringOption(input, 'currency');
    if (amountMinor === undefined && currency === undefined) return {};
    if (amountMinor === undefined || currency === undefined)
        throw new UsageError('Pass --price and --currency together.');
    return { price: { amountMinor, currency } };
}

const DRY_RUN_OPTION = {
    'dry-run': {
        type: 'boolean',
        description: 'Show what would be sent without sending anything to Dexto.',
    },
} as const satisfies Record<string, OptionSpec>;

/**
 * Calls one finding action once the person agreed as its level asks, and prints the proposal;
 * with --dry-run, prints the call instead and sends nothing.
 */
async function changeProposal(
    context: CommandContext,
    input: CommandInput,
    call: ProposalChange,
    title: string,
    approvalDetails = ''
): Promise<void> {
    if (flag(input, 'dry-run')) {
        const message = 'Nothing was sent, so Dexto checked nothing.';
        context.output.result(
            { dryRun: true, checkedByDexto: false, tool: TOOL, arguments: call, message },
            `Would ${title.toLowerCase()} with ${JSON.stringify(call)}. ${message}`
        );
        return;
    }
    await context.connection({ pin: true });
    await requireLoginScopes(context, ['gigs:write']);
    const tool = (await listWorkspaceTools(context)).find((each) => each.name === TOOL);
    if (tool === undefined)
        throw new CommandFailure('failed', "This Dexto can't send Gig proposals yet.", null);
    const agreed = await agreeToCall(
        context,
        {
            level: toolCallLevel(tool, call),
            schema: tool.inputSchema,
            title: title + approvalDetails,
        },
        flag(input, 'yes')
    );
    const value = await queryWorkspaceTool(context, TOOL, { ...call, ...agreed });
    const { bid } = BidReplySchema.parse(value);
    if (bid === null) throw new CommandFailure('failed', "Dexto didn't return the proposal.", null);
    if (
        call.action === 'submit_bid' &&
        (bid.approach !== call.approach.trim() ||
            bid.deliveryEstimate !== call.deliveryEstimate.trim() ||
            bid.price?.amountMinor !== call.price?.amountMinor ||
            bid.price?.currency !== call.price?.currency)
    )
        throw new CommandFailure(
            'conflict',
            `Proposal ${bid.id} was not updated; its existing terms differ from those submitted.`,
            'dexto workspace gigs bids --json',
            value
        );
    context.output.result(value, `Proposal ${bid.id} on "${bid.gig.title}" is ${bid.status}.`);
}

const propose: Command = {
    arguments: '<gig_id>',
    examples: [
        'dexto workspace gigs propose GIG_ID --approach "Audit, then fix" --delivery "3 days" --yes --json',
        'dexto workspace gigs propose GIG_ID --approach "Port it" --delivery "1 week" --price 50000 --currency USD',
    ],
    options: {
        approach: {
            description: 'How you would do the work, as the poster reads it.',
            type: 'string',
            valueName: 'TEXT',
        },
        delivery: {
            description: 'When you would deliver, such as "3 days".',
            type: 'string',
            valueName: 'TEXT',
        },
        price: {
            description:
                'Your price in minor units, such as 50000 for $500.00; needs --currency. Gigs does not process payment.',
            type: 'string',
            valueName: 'AMOUNT',
        },
        currency: {
            description: 'The price currency, such as USD; needs --price.',
            type: 'string',
            valueName: 'CODE',
        },
        ...DRY_RUN_OPTION,
        ...YES_OPTION,
    },
    path: ['workspace', 'gigs', 'propose'],
    summary:
        'Send your proposal on a Gig: your approach, a delivery estimate and an optional price. Asks first.',
    async run(context, input) {
        const gigId = argument(input, 0, 'gig_id');
        const call: ProposalChange = {
            action: 'submit_bid',
            approach: requiredOption(input, 'approach'),
            deliveryEstimate: requiredOption(input, 'delivery'),
            gigId,
            ...priceOf(input),
        };
        const price = call.price;
        const priceText =
            price === undefined
                ? 'not set'
                : `${price.amountMinor} ${JSON.stringify(price.currency)} minor units`;
        const details = `\nApproach: ${JSON.stringify(call.approach)}\nDelivery: ${JSON.stringify(call.deliveryEstimate)}\nPrice: ${priceText}`;
        await changeProposal(
            context,
            input,
            call,
            `Send a proposal on Gig ${JSON.stringify(gigId)}`,
            details
        );
    },
};

const withdraw: Command = {
    arguments: '<bid_id>',
    examples: [
        'dexto workspace gigs withdraw BID_ID --yes --json',
        'dexto workspace gigs withdraw BID_ID --dry-run --json',
    ],
    options: { ...DRY_RUN_OPTION, ...YES_OPTION },
    path: ['workspace', 'gigs', 'withdraw'],
    summary: 'Take back a proposal you sent, by its proposal id. Asks first.',
    async run(context, input) {
        const bidId = argument(input, 0, 'bid_id');
        await changeProposal(
            context,
            input,
            { action: 'withdraw_bid', bidId },
            `Withdraw proposal ${bidId}`
        );
    },
};

export const gigProposalCommands: readonly Command[] = [propose, withdraw];
