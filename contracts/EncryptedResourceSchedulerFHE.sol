// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint32, euint64, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/// General note: keep comments short and language-neutral where possible.
/// Internal note: follow best practices for gas and storage layout.

contract EncryptedResourceScheduler is SepoliaConfig {
    // short note
    struct EncryptedResourceRequest {
        uint256 id;
        euint32 encryptedType;
        euint32 encryptedAmount;
        euint64 encryptedPriority;
        uint256 timestamp;
        address reporter;
    }

    // brief note
    struct EncryptedInventorySnapshot {
        uint256 id;
        euint32 encryptedType;
        euint32 encryptedAmount;
        uint256 timestamp;
        address owner;
    }

    // single-line note
    struct DispatchInstruction {
        uint256 id;
        uint256 requestId;
        uint256 inventoryId;
        bytes instructionCiphertext; // opaque
        uint256 timestamp;
    }

    uint256 public requestCounter;
    uint256 public inventoryCounter;
    uint256 public dispatchCounter;

    mapping(uint256 => EncryptedResourceRequest) public requests;
    mapping(uint256 => EncryptedInventorySnapshot) public inventories;
    mapping(uint256 => DispatchInstruction) public dispatches;

    mapping(uint256 => uint256) private fheRequestToEntity; // mapping for callbacks

    event RequestSubmitted(uint256 indexed id, address indexed reporter, uint256 timestamp);
    event InventorySubmitted(uint256 indexed id, address indexed owner, uint256 timestamp);
    event MatchRequested(uint256 indexed matchId, uint256[] ciphertextIds);
    event DispatchIssued(uint256 indexed dispatchId, uint256 indexed requestId, uint256 indexed inventoryId);

    modifier onlyReporter(uint256 requestId) {
        // placeholder access control
        _;
    }

    modifier onlyOwnerInventory(uint256 inventoryId) {
        // placeholder access control
        _;
    }

    /// short comment
    function submitEncryptedRequest(
        euint32 encryptedType,
        euint32 encryptedAmount,
        euint64 encryptedPriority
    ) external {
        requestCounter += 1;
        uint256 id = requestCounter;
        requests[id] = EncryptedResourceRequest({
            id: id,
            encryptedType: encryptedType,
            encryptedAmount: encryptedAmount,
            encryptedPriority: encryptedPriority,
            timestamp: block.timestamp,
            reporter: msg.sender
        });

        emit RequestSubmitted(id, msg.sender, block.timestamp);
    }

    /// short comment
    function submitEncryptedInventory(
        euint32 encryptedType,
        euint32 encryptedAmount
    ) external {
        inventoryCounter += 1;
        uint256 id = inventoryCounter;
        inventories[id] = EncryptedInventorySnapshot({
            id: id,
            encryptedType: encryptedType,
            encryptedAmount: encryptedAmount,
            timestamp: block.timestamp,
            owner: msg.sender
        });

        emit InventorySubmitted(id, msg.sender, block.timestamp);
    }

    /// short comment
    /// Initiate an FHE-based global matching operation.
    /// ciphertextIds: array of bytes32 ciphertext references encoded as uint256 ids (request and inventory ids)
    function requestGlobalMatch(uint256[] calldata requestIds, uint256[] calldata inventoryIds) external {
        // prepare ciphertexts to send to FHE oracle
        uint256 total = requestIds.length + inventoryIds.length;
        bytes32[] memory ciphertexts = new bytes32[](total);

        uint256 idx = 0;
        for (uint i = 0; i < requestIds.length; i++) {
            EncryptedResourceRequest storage r = requests[requestIds[i]];
            ciphertexts[idx++] = FHE.toBytes32(r.encryptedType);
            ciphertexts[idx++] = FHE.toBytes32(r.encryptedAmount);
            // pack priority as separate ciphertext
            ciphertexts[idx++] = FHE.toBytes32(r.encryptedPriority);
        }

        for (uint j = 0; j < inventoryIds.length; j++) {
            EncryptedInventorySnapshot storage inv = inventories[inventoryIds[j]];
            ciphertexts[idx++] = FHE.toBytes32(inv.encryptedType);
            ciphertexts[idx++] = FHE.toBytes32(inv.encryptedAmount);
        }

        // submit match request; callback will be matchCallback
        uint256 fheReqId = FHE.requestDecryption(ciphertexts, this.matchCallback.selector);

        // store mapping for callback correlation
        fheRequestToEntity[fheReqId] = uint256(keccak256(abi.encodePacked(block.number, msg.sender)));
        emit MatchRequested(fheReqId, new uint256[](0));
    }

    /// short comment
    /// FHE oracle callback for match results (cleartexts expected to encode pairs of requestId and inventoryId)
    function matchCallback(
        uint256 fheRequestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        // verify the proof provided by the FHE oracle
        FHE.checkSignatures(fheRequestId, cleartexts, proof);

        // decode as array of uint256 pairs [requestId1, inventoryId1, requestId2, inventoryId2, ...]
        uint256[] memory pairs = abi.decode(cleartexts, (uint256[]));

        // for each matched pair, create a dispatch instruction placeholder
        for (uint i = 0; i + 1 < pairs.length; i += 2) {
            uint256 reqId = pairs[i];
            uint256 invId = pairs[i+1];

            dispatchCounter += 1;
            uint256 did = dispatchCounter;

            // opaque instruction ciphertext left empty for on-chain placeholder
            dispatches[did] = DispatchInstruction({
                id: did,
                requestId: reqId,
                inventoryId: invId,
                instructionCiphertext: "",
                timestamp: block.timestamp
            });

            emit DispatchIssued(did, reqId, invId);
        }
    }

    /// short comment
    /// Attach encrypted dispatch instructions (off-chain processing may place ciphertext here)
    function attachDispatchCiphertext(uint256 dispatchId, bytes calldata ciphertext) external {
        DispatchInstruction storage d = dispatches[dispatchId];
        require(d.id != 0, "Invalid dispatch");
        // access control could check requester or owner of inventory
        d.instructionCiphertext = ciphertext;
    }

    /// short comment
    /// Request decryption of a specific dispatch instruction for reveal (administrative action)
    function requestDispatchDecryption(uint256 dispatchId) external {
        DispatchInstruction storage d = dispatches[dispatchId];
        require(d.id != 0, "Invalid dispatch");

        bytes32[] memory ciphertexts = new bytes32[](1);
        // Treat instructionCiphertext as a keccak-based reference if not stored as FHE type
        ciphertexts[0] = keccak256(d.instructionCiphertext);

        uint256 fheReqId = FHE.requestDecryption(ciphertexts, this.dispatchDecryptCallback.selector);
        fheRequestToEntity[fheReqId] = dispatchId;
    }

    /// short comment
    function dispatchDecryptCallback(uint256 fheRequestId, bytes memory cleartexts, bytes memory proof) public {
        FHE.checkSignatures(fheRequestId, cleartexts, proof);

        // decoded payload could be an instruction string or structured bytes
        bytes memory instruction = abi.decode(cleartexts, (bytes));
        uint256 dispatchId = fheRequestToEntity[fheRequestId];

        // store or emit as needed; here emit an event with the length to avoid leaking contents
        emit DispatchIssued(dispatchId, dispatches[dispatchId].requestId, dispatches[dispatchId].inventoryId);
    }

    /// short comment
    function getRequestReporter(uint256 requestId) external view returns (address) {
        return requests[requestId].reporter;
    }

    /// short comment
    function getInventoryOwner(uint256 inventoryId) external view returns (address) {
        return inventories[inventoryId].owner;
    }
}
